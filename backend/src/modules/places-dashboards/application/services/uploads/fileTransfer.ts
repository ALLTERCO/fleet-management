import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
    FILE_TRANSFER_MAX_CHUNK_BYTES,
    type FileTransferBeginParams,
    type FileTransferOptions,
    type FileTransferReadChunkParams,
    type FileTransferTarget,
    type FileTransferUploadParams,
    type FileTransferWriteChunkParams,
    type FileUploadKind
} from '@contracts/fileTransfer';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';
import {
    exportOwnership,
    kv,
    uploadSessions
} from '@platform/redis/services/redisServices.service';
import {getComponent} from '@platform/rpc/services/Commander';
import RpcError from '@platform/rpc/types/RpcError';
import {computeSha256} from '@platform/shared/services/fileSha256';
import {getLogger} from '@platform/shared/services/logging/logger';
import {SvgSanitizeHost} from '@platform/shared/svgSanitizeHost';
import {
    auditLogsPath,
    backgroundsPath,
    emReportsPath,
    reportImagesPath
} from '@platform/web/utils/webUploadPaths.util';
import sharp from 'sharp';

import {getAuditExportOwner} from '../../../../audit/application/services/auditExportTicket.service';
import {getAssetById} from '../../../adapters/repositories/asset/assetRepository';
import {
    BASE64_PATTERN,
    contentTypeForFile,
    DEFAULT_READ_CHUNK_BYTES,
    FIRMWARE_MAX_BYTES,
    finalizeClaimKey,
    MEDIA_MAX_BYTES,
    ticketKind,
    writeLockKey
} from '../../utils/placesDashboardsFileTransfer.util';
import {
    backgroundDisplayName,
    backgroundThumbName,
    safeOrgSegment
} from '../../utils/placesDashboardsMediaAssetLibrary.util';
import {isValidPictureUsername} from '../../utils/placesDashboardsProfilePicturePath.util';
import {UPLOAD_STAGING_CLEANUP_BATCH_SIZE} from '../../utils/placesDashboardsUploadCleanup.util';
import {requireOwnedUploadSession} from '../../utils/placesDashboardsUploadSessionsUploads.util';
import {AssetStorage} from '../asset/assetStorage';
import {AssetUpload} from '../asset/assetUpload';
import {resolveAssetDiskPath} from '../asset/placesDashboardsAssetPaths.service';
import {FloorPlanUpload} from '../floorPlanUpload';
import {MediaAssetLibrary} from '../mediaAssetLibrary';
import {floorPlanUploadRoot} from '../placesDashboardsFloorPlanPaths.service';
import {
    getAssetBytes,
    insertAsset,
    isAllowedContentType
} from '../ports/emailAssets.slot';
import {isExportOwner} from '../ports/exportOwnership.slot';
import {withOrganizationActivity} from '../ports/organizationActivity.slot';
import {
    consumeUploadTicket,
    issueUploadTicket,
    type UploadTicketPayload,
    type UploadTicketUser
} from '../uploadTickets';
import {profilePictureAbsPath} from './profilePicturePath';
import {
    assertProfilePictureVisible,
    ProfilePictureUser,
    pictureActorFromSender,
    resolvePictureUserId
} from './profilePictureUser';
import {
    UploadCleanup,
    uploadStagingPath,
    uploadStagingRoot
} from './uploadCleanup';
import {UploadQuota} from './uploadQuota';
import {UploadSessions} from './uploadSessions';

import type {Caller} from '@platform/rpc/Caller';
import type {BackupFileTransfer as BackupComponent} from '../../../public/types/placesDashboards.backupFileTransfer.types';
import type {FirmwareUploadInput} from '../../types/placesDashboardsFileTransfer.types';
import type {
    UploadSession,
    UploadSessionOwner
} from '../../types/placesDashboardsUploadSessions.types';

const WRITE_LOCK_TTL_SEC = 120;
const RESPONSE_METADATA_RESERVE_BYTES = 4096;
const EMAIL_MAX_BYTES = envInt(
    'FM_EMAIL_ATTACHMENT_MAX_BYTES',
    5 * 1024 * 1024,
    1024
);
const FLOOR_PLAN_MAX_BYTES = envInt(
    'FM_FLOOR_PLAN_MAX_BYTES',
    5 * 1024 * 1024,
    1024
);
const VISUAL_ASSET_MAX_BYTES = Math.min(
    1024 * 1024,
    envInt('FM_VIRTUAL_IMAGE_MAX_BYTES', 1024 * 1024, 1)
);
const REPORT_ARTIFACT_PATTERN =
    /^[a-zA-Z0-9\-_.]+\.(csv(\.gz)?|html|xlsx|pdf)$/;
const AUDIT_ARTIFACT_PATTERN = /^audit-log-([0-9]+|fleet)-\d+\.csv$/;

interface StoredFileResult {
    filePath: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    sha256?: string;
}

/** What a module that owns an upload kind hands file transfer. */
interface UploadKindHandler {
    /** Throws when the file name is not one this kind accepts. */
    checkFileName(fileName: string): void;
    processUpload(input: FirmwareUploadInput): Promise<Record<string, unknown>>;
    /** Download kinds this module serves; undefined when not found. */
    downloads: Record<
        string,
        (
            artifactId: string,
            owner: UploadSessionOwner
        ) => Promise<StoredFileResult | undefined>
    >;
}

interface FileTransferBeginResult {
    uploadId: string;
    nextOffset: number;
    expiresAt: string;
    maxChunkBytes: number;
}

interface FileTransferWriteResult {
    uploadId: string;
    nextOffset: number;
    complete: boolean;
}

interface FileTransferGetResult {
    uploadId: string;
    kind: string;
    status: UploadSession['status'];
    nextOffset: number;
    sizeBytes: number;
    sha256: string;
    expiresAt: string;
    result?: Record<string, unknown>;
}

interface FileTransferFinalizeResult {
    uploadId: string;
    kind: FileUploadKind;
    sizeBytes: number;
    sha256: string;
    result: Record<string, unknown>;
}

interface FileTransferReadResult {
    fileName: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    offset: number;
    nextOffset: number;
    eof: boolean;
    dataBase64: string;
}

interface BackgroundUploadInput {
    tempPath: string;
    originalName: string;
    organizationId: string;
}

async function withTenantFileActivity<T>(
    organizationId: string | undefined | null,
    work: () => Promise<T>
): Promise<T> {
    if (!organizationId) return work();
    return withOrganizationActivity({organizationId, kind: 'file'}, work);
}

function invalidParams(message: string): never {
    throw RpcError.InvalidParams(message);
}

function operationUnavailable(operation: string): never {
    throw RpcError.Domain('OperationFailed', {
        message: `${operation} outcome is unknown`,
        operation,
        details: {reason: 'outcome_unknown'}
    });
}

function uploadOwner(sender: Caller): UploadSessionOwner {
    const userId = sender.getUserId();
    if (!userId) {
        throw RpcError.InvalidParams(
            'file transfer requires a stable authenticated user id'
        );
    }
    return {
        organizationId: sender.getOrganizationId(),
        userId,
        username: sender.getUser()?.username,
        credentialId: sender.getCredentialId()
    };
}

function ticketUser(owner: UploadSessionOwner): UploadTicketUser {
    return {
        organizationId: owner.organizationId,
        userId: owner.userId,
        username: owner.username
    };
}

function ticketPayload(
    target: FileTransferTarget | undefined
): UploadTicketPayload {
    return {
        locationId: target?.locationId,
        username: target?.username,
        resourceKind: target?.resourceKind,
        resourceId: target?.resourceId
    };
}

function uploadTempPath(uploadId: string): string {
    return uploadStagingPath(uploadId);
}

async function withUploadLock<T>(
    uploadId: string,
    action: () => Promise<T>
): Promise<T> {
    const token = crypto.randomUUID();
    const key = writeLockKey(uploadId);
    if (!(await kv.setIfAbsent(key, token, WRITE_LOCK_TTL_SEC))) {
        throw RpcError.Domain('ResourceConflict', {
            details: {resourceType: 'file_upload', identifier: uploadId}
        });
    }
    try {
        return await action();
    } finally {
        await kv.compareAndDelete(key, token);
    }
}

function uploadLimits(): Record<FileUploadKind, number> {
    return {
        backup_import: tuning.backup.importMaxBytes,
        firmware: FIRMWARE_MAX_BYTES,
        background: MEDIA_MAX_BYTES,
        profile_picture: MEDIA_MAX_BYTES,
        report_image: MEDIA_MAX_BYTES,
        email_asset: EMAIL_MAX_BYTES,
        floor_plan: FLOOR_PLAN_MAX_BYTES,
        visual_asset: VISUAL_ASSET_MAX_BYTES
    };
}

function maxUploadBytes(kind: FileUploadKind): number {
    return uploadLimits()[kind];
}

function largestUploadBytes(): number {
    return Math.max(...Object.values(uploadLimits()));
}

export function decodeCanonicalFileChunk(data: string): Buffer {
    const maxEncodedLength = 4 * Math.ceil(FILE_TRANSFER_MAX_CHUNK_BYTES / 3);
    if (
        data.length === 0 ||
        data.length > maxEncodedLength ||
        data.length % 4 !== 0 ||
        !BASE64_PATTERN.test(data)
    ) {
        invalidParams('data must be canonical padded base64');
    }
    const bytes = Buffer.from(data, 'base64');
    if (
        bytes.byteLength === 0 ||
        bytes.byteLength > FILE_TRANSFER_MAX_CHUNK_BYTES ||
        bytes.toString('base64') !== data
    ) {
        invalidParams('data must be canonical padded base64');
    }
    return bytes;
}

async function createEmptyUploadFile(uploadId: string): Promise<void> {
    await fs.mkdir(path.dirname(uploadTempPath(uploadId)), {recursive: true});
    const file = await fs.open(uploadTempPath(uploadId), 'wx', 0o600);
    await file.close();
}

async function writeFileChunk(
    uploadId: string,
    offset: number,
    bytes: Buffer
): Promise<void> {
    const file = await fs.open(uploadTempPath(uploadId), 'r+');
    try {
        let written = 0;
        while (written < bytes.byteLength) {
            const result = await file.write(
                bytes,
                written,
                bytes.byteLength - written,
                offset + written
            );
            if (result.bytesWritten === 0) {
                throw new Error('file transfer write made no progress');
            }
            written += result.bytesWritten;
        }
        await file.sync();
    } finally {
        await file.close();
    }
}

async function chunkMatches(
    uploadId: string,
    offset: number,
    expected: Buffer
): Promise<boolean> {
    const file = await fs.open(uploadTempPath(uploadId), 'r');
    try {
        const actual = Buffer.alloc(expected.byteLength);
        const {bytesRead} = await file.read(
            actual,
            0,
            expected.byteLength,
            offset
        );
        return bytesRead === expected.byteLength && actual.equals(expected);
    } finally {
        await file.close();
    }
}

async function removeTempFile(uploadId: string): Promise<void> {
    await fs
        .unlink(uploadTempPath(uploadId))
        .catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
        });
}

export async function purgeOrganizationUploadStaging(input: {
    organizationId: string;
    sessionIds: readonly string[];
    signal: AbortSignal;
    assertFence(): Promise<void>;
}): Promise<void> {
    const sessionPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const sessionId of input.sessionIds) {
        input.signal.throwIfAborted();
        if (!sessionPattern.test(sessionId))
            throw new Error('organization_upload_scope_invalid');
        const session = await UploadSessions.loadUploadSession(sessionId);
        if (
            !session ||
            session.id !== sessionId ||
            session.owner.organizationId !== input.organizationId
        ) {
            throw new Error('organization_upload_owner_unverified');
        }
    }
    const directory = await fs
        .opendir(uploadStagingRoot)
        .catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null;
            throw error;
        });
    if (!directory) return;
    let inspected = 0;
    for await (const entry of directory) {
        input.signal.throwIfAborted();
        if (++inspected % UPLOAD_STAGING_CLEANUP_BATCH_SIZE === 0)
            await input.assertFence();
        if (!sessionPattern.test(entry.name)) continue;
        if (!entry.isFile() || entry.isSymbolicLink())
            throw new Error('organization_upload_scope_invalid');
        const session = await UploadSessions.loadUploadSession(entry.name);
        if (
            !session ||
            session.id !== entry.name ||
            !session.owner.organizationId
        )
            throw new Error('organization_upload_owner_unverified');
        if (session.owner.organizationId !== input.organizationId) continue;
        await input.assertFence();
        const target = uploadTempPath(entry.name);
        try {
            const stat = await fs.lstat(target);
            if (!stat.isFile() || stat.isSymbolicLink())
                throw new Error('organization_upload_scope_invalid');
            await fs.unlink(target);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        try {
            await fs.lstat(target);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
            throw error;
        }
        throw new Error('organization_upload_residue');
    }
}

export async function purgeOrganizationReportFiles(input: {
    organizationId: string;
    filenames: readonly string[];
    signal: AbortSignal;
    assertFence(): Promise<void>;
}): Promise<{filePaths: string[]}> {
    const captured = new Set(input.filenames);
    const filePaths = new Set<string>();
    const ownerOf = async (filename: string): Promise<string> => {
        if (
            !REPORT_ARTIFACT_PATTERN.test(filename) ||
            path.basename(filename) !== filename
        )
            throw new Error('organization_report_scope_invalid');
        const raw = await exportOwnership.get(filename);
        if (raw?.startsWith('{')) {
            let owner: unknown;
            try {
                owner = JSON.parse(raw);
            } catch {
                throw new Error('organization_report_owner_unverified');
            }
            const principal = owner as {
                organizationId?: unknown;
                userId?: unknown;
            } | null;
            if (
                typeof principal?.organizationId !== 'string' ||
                !principal.organizationId ||
                typeof principal.userId !== 'string' ||
                !principal.userId
            )
                throw new Error('organization_report_owner_unverified');
            return principal.organizationId;
        }
        const rows = await queryRows<{organization_id: string}>(
            'SELECT DISTINCT owner.organization_id FROM logging.report_instances instance JOIN logging.report_configs owner ON owner.id=instance.report_config_id WHERE instance.file_path IN ($1,$2)',
            [filename, `uploads/reports/${filename}`]
        );
        if (rows.length === 1 && rows[0].organization_id)
            return rows[0].organization_id;
        if (rows.length)
            throw new Error('organization_report_owner_unverified');
        // The captured list also includes surviving tenant report jobs after download-owner expiry.
        if (captured.has(filename)) return input.organizationId;
        throw new Error('organization_report_owner_unverified');
    };
    const remove = async (filename: string) => {
        input.signal.throwIfAborted();
        await input.assertFence();
        const target = path.join(emReportsPath, filename);
        try {
            const stat = await fs.lstat(target);
            if (!stat.isFile() || stat.isSymbolicLink())
                throw new Error('organization_report_scope_invalid');
            await fs.unlink(target);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        try {
            await fs.lstat(target);
            throw new Error('organization_report_residue');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        filePaths.add(target);
    };
    for (const filename of captured) {
        input.signal.throwIfAborted();
        if ((await ownerOf(filename)) !== input.organizationId)
            throw new Error('organization_report_owner_unverified');
        await remove(filename);
    }
    const directory = await fs
        .opendir(emReportsPath)
        .catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null;
            throw error;
        });
    if (!directory) return {filePaths: [...filePaths]};
    let inspected = 0;
    for await (const entry of directory) {
        input.signal.throwIfAborted();
        if (++inspected % UPLOAD_STAGING_CLEANUP_BATCH_SIZE === 0)
            await input.assertFence();
        if (!REPORT_ARTIFACT_PATTERN.test(entry.name)) continue;
        if (!entry.isFile() || entry.isSymbolicLink())
            throw new Error('organization_report_scope_invalid');
        if ((await ownerOf(entry.name)) !== input.organizationId) continue;
        await remove(entry.name);
    }
    return {filePaths: [...filePaths]};
}

export async function getOwnedFileTransfer(
    params: FileTransferUploadParams,
    sender: Caller
): Promise<UploadSession> {
    return withTenantFileActivity(sender.getOrganizationId(), async () => {
        return requireOwnedUploadSession(
            await UploadSessions.loadUploadSession(params.uploadId),
            uploadOwner(sender)
        );
    });
}

export async function getFileTransfer(
    params: FileTransferUploadParams,
    sender: Caller
): Promise<FileTransferGetResult> {
    const session = await getOwnedFileTransfer(params, sender);
    return {
        uploadId: session.id,
        kind: session.kind,
        status: session.status,
        nextOffset: session.offsetBytes,
        sizeBytes: session.sizeBytes,
        sha256: session.expectedSha256 ?? '',
        expiresAt: new Date(session.expiresAt).toISOString(),
        ...(session.status === 'finalized' && session.result
            ? {result: session.result}
            : {})
    };
}

export async function writeFileTransferChunk(
    params: FileTransferWriteChunkParams,
    sender: Caller
): Promise<FileTransferWriteResult> {
    return withTenantFileActivity(sender.getOrganizationId(), async () => {
        const bytes = decodeCanonicalFileChunk(params.data);
        const owner = uploadOwner(sender);
        return withUploadLock(params.uploadId, async () => {
            const session = requireOwnedUploadSession(
                await UploadSessions.loadUploadSession(params.uploadId),
                owner
            );
            if (session.status !== 'open') {
                throw RpcError.Domain('ResourceConflict', {
                    details: {
                        resourceType: 'file_upload',
                        identifier: params.uploadId
                    }
                });
            }
            if (
                params.offset < session.offsetBytes &&
                params.offset + bytes.byteLength <= session.offsetBytes &&
                (await chunkMatches(params.uploadId, params.offset, bytes))
            ) {
                return {
                    uploadId: session.id,
                    nextOffset: session.offsetBytes,
                    complete: session.offsetBytes === session.sizeBytes
                };
            }
            if (session.offsetBytes !== params.offset) {
                throw RpcError.Domain('ResourceConflict', {
                    details: {
                        resourceType: 'file_upload_offset',
                        expectedOffset: session.offsetBytes
                    }
                });
            }
            if (params.offset + bytes.byteLength > session.sizeBytes) {
                invalidParams('chunk exceeds declared upload size');
            }
            await writeFileChunk(params.uploadId, params.offset, bytes);
            const next = await UploadSessions.appendUploadChunk({
                sessionId: params.uploadId,
                owner,
                offsetBytes: params.offset,
                chunkBytes: bytes.byteLength
            });
            return {
                uploadId: next.id,
                nextOffset: next.offsetBytes,
                complete: next.offsetBytes === next.sizeBytes
            };
        });
    });
}

export async function processBackupImportUpload(input: {
    filePath: string;
    organizationId: string | null;
    sender: Caller;
    requestedName?: string;
    originalFileName: string;
}): Promise<Record<string, unknown>> {
    const component = getComponent('backup') as BackupComponent | undefined;
    if (!component) throw RpcError.Unavailable('backup');
    const bytes = await fs.readFile(input.filePath);
    const backup = await component.importBackup({
        fileBuffer: bytes,
        organizationId: input.organizationId,
        sender: input.sender,
        requestedName: input.requestedName,
        originalFileName: input.originalFileName
    });
    return backup as unknown as Record<string, unknown>;
}

export async function writeMetadataStrippedOriginal(
    tempPath: string,
    destPath: string
): Promise<void> {
    const stripped = await sharp(tempPath, {animated: true}).toBuffer();
    await fs.writeFile(destPath, stripped);
}

export async function processProfilePictureUpload(input: {
    tempPath: string;
    username: string;
    userId: string;
}): Promise<Record<string, unknown>> {
    if (!isValidPictureUsername(input.username)) {
        invalidParams('invalid username');
    }
    const destPath = profilePictureAbsPath(input.userId);
    await fs.mkdir(path.dirname(destPath), {recursive: true});
    await sharp(input.tempPath).png().toFile(destPath);
    return {
        artifactId: input.username,
        fileName: path.basename(destPath)
    };
}

const DETECTED_IMAGE_TYPES: Readonly<Record<string, string>> = {
    png: 'image/png',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml'
};

export async function processFloorPlanUpload(
    input: {
        filePath: string;
        locationId: number;
        contentType: string;
    },
    floorPlanUpload: FloorPlanUpload
): Promise<{
    url: string;
    widthPx: number;
    heightPx: number;
    sha256: string;
    sizeBytes: number;
    contentType: string;
    artifactId: string;
}> {
    const owners = await queryRows<{organization_id: string}>(
        'SELECT organization_id FROM organization.locations WHERE id=$1',
        [input.locationId]
    );
    const organizationId = owners[0]?.organization_id;
    if (!organizationId) throw RpcError.NotFound('location', input.locationId);
    return withOrganizationActivity(
        {organizationId, kind: 'file'},
        async () => {
            const {locationId} = input;
            if (!Number.isInteger(locationId) || Number(locationId) < 1) {
                invalidParams('floor_plan requires a valid target.locationId');
            }
            const contentType = input.contentType.toLowerCase();
            if (!FloorPlanUpload.ALLOWED_MIME.has(contentType)) {
                invalidParams(
                    `unsupported floor plan content type "${contentType}"`
                );
            }
            const bytes = await fs.readFile(input.filePath);
            const saved = await floorPlanUpload.saveFloorPlan({
                locationId: Number(locationId),
                contentType,
                bytes
            });
            return {
                ...saved,
                artifactId: `${locationId}:${path.basename(saved.url)}`
            };
        }
    );
}

async function processVisualAssetUpload(
    session: UploadSession,
    sender: Caller,
    assetUpload: AssetUpload
): Promise<Record<string, unknown>> {
    const organizationId = sender.getOrganizationId();
    if (!organizationId) invalidParams('organization context required');
    const bytes = await fs.readFile(uploadTempPath(session.id));
    return (await assetUpload.uploadAsset({
        organizationId,
        uploadedBy:
            sender.getUser()?.username ?? sender.getUserId() ?? 'unknown',
        contentType: session.contentType ?? '',
        bytes,
        label: session.options?.label as string | null | undefined,
        context: session.options?.context as string | undefined
    })) as unknown as Record<string, unknown>;
}

async function verifyCompletedUpload(session: UploadSession): Promise<string> {
    if (session.offsetBytes !== session.sizeBytes) {
        throw RpcError.Domain('ResourceConflict', {
            details: {
                resourceType: 'file_upload_offset',
                expectedOffset: session.sizeBytes,
                actualOffset: session.offsetBytes
            }
        });
    }
    const sha256 = await computeSha256(uploadTempPath(session.id));
    if (sha256.toLowerCase() !== session.expectedSha256?.toLowerCase()) {
        throw RpcError.Domain('ResourceConflict', {
            details: {resourceType: 'file_upload_checksum'}
        });
    }
    return sha256.toLowerCase();
}

async function markOutcomeUnknown(session: UploadSession): Promise<void> {
    await UploadSessions.saveUploadSession({
        ...session,
        status: 'outcome_unknown',
        updatedAt: Date.now()
    }).catch(() => undefined);
}

async function resolveKnownFile(
    root: string,
    fileName: string
): Promise<StoredFileResult> {
    const safeName = path.basename(fileName);
    const filePath = path.join(root, safeName);
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile()) throw RpcError.NotFound('file_artifact', safeName);
    return {
        filePath,
        fileName: safeName,
        contentType: contentTypeForFile(safeName),
        sizeBytes: stat.size
    };
}

/** What FileTransfer offers its takers. */
interface FileTransferContract
    extends Pick<
        FileTransfer,
        | 'registerUploadKind'
        | 'beginFileTransfer'
        | 'processFirmwareUpload'
        | 'resolveEmailAssetContentType'
        | 'processEmailAssetUpload'
        | 'finalizeFileTransfer'
        | 'cancelFileTransfer'
        | 'processBackgroundUpload'
        | 'processReportImageUpload'
        | 'readFileTransferChunk'
    > {}

@Injectable()
export class FileTransfer implements FileTransferContract {
    private static readonly DETECTABLE_IMAGE_TYPES = new Set(
        Object.values(DETECTED_IMAGE_TYPES)
    );

    private readonly logger = getLogger('file-transfer');

    private readonly uploadKindHandlers = new Map<string, UploadKindHandler>();

    private undetectableTypesWarned = false;

    public constructor(
        private readonly mediaAssets: MediaAssetLibrary,
        private readonly uploadCleanup: UploadCleanup,
        private readonly uploadQuota: UploadQuota,
        private readonly profilePictureUser: ProfilePictureUser,
        private readonly floorPlanUpload: FloorPlanUpload,
        private readonly assetUpload: AssetUpload,
        private readonly svgSanitizeHost: SvgSanitizeHost
    ) {}

    // The SVG clean-up runs on a worker thread with a deadline.
    async sanitizeAssetBytes(
        contentType: string,
        bytes: Buffer
    ): Promise<Buffer> {
        return contentType === 'image/svg+xml'
            ? await this.svgSanitizeHost.sanitizeSvgInWorker(
                  bytes,
                  EMAIL_MAX_BYTES
              )
            : bytes;
    }

    registerUploadKind(kind: string, handler: UploadKindHandler): void {
        this.uploadKindHandlers.set(kind, handler);
    }

    private uploadKindHandler(kind: string): UploadKindHandler {
        const handler = this.uploadKindHandlers.get(kind);
        if (!handler) throw RpcError.Unavailable(kind);
        return handler;
    }

    private validateBegin(params: FileTransferBeginParams): void {
        if (params.sizeBytes > maxUploadBytes(params.kind)) {
            invalidParams(`${params.kind} upload exceeds its size limit`);
        }
        if (path.basename(params.fileName) !== params.fileName) {
            invalidParams('fileName must not contain a path');
        }
        if (
            params.kind === 'backup_import' &&
            path.extname(params.fileName).toLowerCase() !== '.zip'
        ) {
            invalidParams('backup_import requires a .zip file');
        }
        if (params.kind === 'firmware')
            this.uploadKindHandler('firmware').checkFileName(params.fileName);
        if (
            params.kind === 'background' &&
            !this.mediaAssets.safeBackgroundName(params.fileName)
        ) {
            invalidParams('unsupported background image type');
        }
        if (
            params.kind === 'profile_picture' &&
            !params.contentType.toLowerCase().startsWith('image/')
        ) {
            invalidParams('profile_picture requires an image content type');
        }
        if (params.kind === 'report_image') {
            const ext = path.extname(params.fileName).toLowerCase();
            if (!this.mediaAssets.ALLOWED_REPORT_IMAGE_EXT.has(ext)) {
                invalidParams('unsupported report image type');
            }
        }
        if (
            params.kind === 'email_asset' &&
            !isAllowedContentType(params.contentType)
        ) {
            invalidParams('unsupported email asset content type');
        }
        if (
            params.kind === 'floor_plan' &&
            !FloorPlanUpload.ALLOWED_MIME.has(params.contentType.toLowerCase())
        ) {
            invalidParams('unsupported floor plan content type');
        }
        if (
            params.kind === 'visual_asset' &&
            !AssetStorage.ALLOWED_MIME.has(params.contentType.toLowerCase())
        ) {
            invalidParams('unsupported visual asset content type');
        }
        if (params.kind === 'floor_plan' && !params.target?.locationId) {
            invalidParams('floor_plan requires target.locationId');
        }
        if (params.kind === 'profile_picture' && !params.target?.username) {
            invalidParams('profile_picture requires target.username');
        }
        if (params.kind === 'report_image' && !params.target?.reportName) {
            invalidParams('report_image requires target.reportName');
        }
        if (
            params.kind === 'visual_asset' &&
            (!params.target?.resourceKind || !params.target.resourceId)
        ) {
            invalidParams(
                'visual_asset requires target.resourceKind and target.resourceId'
            );
        }
        if (
            params.kind === 'visual_asset' &&
            params.target?.resourceKind === 'group' &&
            !/^[1-9]\d*$/.test(params.target.resourceId ?? '')
        ) {
            invalidParams('group resourceId must be a positive decimal string');
        }
    }

    async beginFileTransfer(
        params: FileTransferBeginParams,
        sender: Caller
    ): Promise<FileTransferBeginResult> {
        return withTenantFileActivity(sender.getOrganizationId(), async () => {
            this.validateBegin(params);
            await this.uploadCleanup.runUploadStagingCleanupBatch();
            const owner = uploadOwner(sender);
            if (
                params.kind !== 'firmware' &&
                params.kind !== 'profile_picture' &&
                !owner.organizationId
            ) {
                invalidParams(
                    'organization context required for this upload kind'
                );
            }
            const payload = ticketPayload(params.target);
            const sessionId = crypto.randomUUID();
            await this.uploadQuota.acquireUploadQuota({
                userId: owner.userId ?? '',
                organizationId: owner.organizationId ?? null,
                sessionId,
                bytes: params.sizeBytes,
                expiresAtMs: Date.now() + tuning.upload.sessionTtlMs,
                largestUploadBytes: largestUploadBytes()
            });
            const quotaHold = {
                id: sessionId,
                sizeBytes: params.sizeBytes,
                owner
            };
            try {
                const issued = await issueUploadTicket({
                    kind: ticketKind(params.kind),
                    user: ticketUser(owner),
                    payload
                });
                const consumed = await consumeUploadTicket({
                    token: issued.token,
                    kind: ticketKind(params.kind),
                    user: ticketUser(owner),
                    payload
                });
                if (!consumed)
                    throw RpcError.OperationFailed('create upload session');

                const session = await UploadSessions.beginUploadSession({
                    id: sessionId,
                    kind: ticketKind(params.kind),
                    owner,
                    fileName: params.fileName,
                    sizeBytes: params.sizeBytes,
                    expectedSha256: params.sha256.toLowerCase(),
                    contentType: params.contentType.toLowerCase(),
                    target: params.target as
                        | Record<string, unknown>
                        | undefined,
                    options: params.options as
                        | Record<string, unknown>
                        | undefined
                });
                try {
                    await createEmptyUploadFile(session.id);
                } catch (error) {
                    await uploadSessions.delete(session.id);
                    throw error;
                }
                return {
                    uploadId: session.id,
                    nextOffset: 0,
                    expiresAt: new Date(session.expiresAt).toISOString(),
                    maxChunkBytes: FILE_TRANSFER_MAX_CHUNK_BYTES
                };
            } catch (error) {
                await this.uploadQuota.releaseUploadQuota(quotaHold);
                throw error;
            }
        });
    }

    // The HTTP upload route stores firmware through the same handler.
    processFirmwareUpload(
        input: FirmwareUploadInput
    ): Promise<Record<string, unknown>> {
        return withTenantFileActivity(input.owner?.organizationId, () =>
            this.uploadKindHandler('firmware').processUpload(input)
        );
    }

    // The real format decides the stored type; a type with no detector keeps the declared one.
    async resolveEmailAssetContentType(
        raw: Buffer,
        declared: string,
        allowed: (mime: string) => boolean = isAllowedContentType
    ): Promise<string> {
        const declaredType = declared.toLowerCase();
        if (!FileTransfer.DETECTABLE_IMAGE_TYPES.has(declaredType)) {
            if (!this.undetectableTypesWarned) {
                this.undetectableTypesWarned = true;
                this.logger.warn(
                    'Email asset type "%s" has no format detector; the declared type is stored',
                    declaredType
                );
            }
            return declaredType;
        }
        const format = await sharp(raw)
            .metadata()
            .then((meta) => meta.format)
            .catch(() => undefined);
        const detected = format ? DETECTED_IMAGE_TYPES[format] : undefined;
        if (!detected || !allowed(detected)) {
            invalidParams('email asset content is not an allowed image format');
        }
        return detected;
    }

    async processEmailAssetUpload(input: {
        tempPath: string;
        organizationId: string;
        originalName: string;
        contentType: string;
    }): Promise<Record<string, unknown>> {
        return withOrganizationActivity(
            {organizationId: input.organizationId, kind: 'file'},
            async () => {
                if (!isAllowedContentType(input.contentType)) {
                    invalidParams(
                        `content type "${input.contentType}" is not allowed`
                    );
                }
                const raw = await fs.readFile(input.tempPath);
                const contentType = await this.resolveEmailAssetContentType(
                    raw,
                    input.contentType
                );
                const bytes = await this.sanitizeAssetBytes(contentType, raw);
                const sha256 = crypto
                    .createHash('sha256')
                    .update(bytes)
                    .digest('hex');
                const inserted = await insertAsset({
                    organizationId: input.organizationId,
                    filename: input.originalName.slice(0, 255),
                    contentType,
                    sizeBytes: bytes.byteLength,
                    sha256,
                    bytes
                });
                return inserted as unknown as Record<string, unknown>;
            }
        );
    }

    private async processCompletedUpload(
        session: UploadSession,
        sender: Caller
    ): Promise<Record<string, unknown>> {
        const target = session.target ?? {};
        const options = session.options as FileTransferOptions | undefined;
        switch (session.kind) {
            case 'backup_import':
                return processBackupImportUpload({
                    filePath: uploadTempPath(session.id),
                    organizationId: sender.getOrganizationId() ?? null,
                    sender,
                    requestedName: session.options?.requestedName as
                        | string
                        | undefined,
                    originalFileName: session.fileName
                });
            case 'firmware':
                return this.processFirmwareUpload({
                    tempPath: uploadTempPath(session.id),
                    originalName: session.fileName,
                    sizeBytes: session.sizeBytes,
                    uploadedBy: sender.getUser()?.username ?? 'unknown',
                    options,
                    owner: session.owner,
                    sha256: session.expectedSha256,
                    contentType: session.contentType
                });
            case 'background':
                return this.processBackgroundUpload({
                    tempPath: uploadTempPath(session.id),
                    originalName: session.fileName,
                    organizationId: sender.getOrganizationId() ?? ''
                });
            case 'profile_picture': {
                const username = String(target.username ?? '');
                const userId = await resolvePictureUserId(
                    pictureActorFromSender(sender),
                    username
                );
                await assertProfilePictureVisible(sender, userId);
                return processProfilePictureUpload({
                    tempPath: uploadTempPath(session.id),
                    username,
                    userId
                });
            }
            case 'report_image':
                return this.processReportImageUpload({
                    tempPath: uploadTempPath(session.id),
                    originalName: session.fileName,
                    reportName: String(target.reportName ?? ''),
                    organizationId: sender.getOrganizationId() ?? ''
                });
            case 'email_asset':
                return this.processEmailAssetUpload({
                    tempPath: uploadTempPath(session.id),
                    organizationId: sender.getOrganizationId() ?? '',
                    originalName: session.fileName,
                    contentType: session.contentType ?? ''
                });
            case 'floor_plan':
                return processFloorPlanUpload(
                    {
                        filePath: uploadTempPath(session.id),
                        locationId: Number(session.target?.locationId),
                        contentType: session.contentType ?? ''
                    },
                    this.floorPlanUpload
                );
            case 'visual_asset':
                return processVisualAssetUpload(
                    session,
                    sender,
                    this.assetUpload
                );
            default:
                return invalidParams('unsupported upload kind');
        }
    }

    async finalizeFileTransfer(
        params: FileTransferUploadParams,
        sender: Caller
    ): Promise<FileTransferFinalizeResult> {
        return withTenantFileActivity(sender.getOrganizationId(), async () => {
            const owner = uploadOwner(sender);
            return withUploadLock(params.uploadId, async () => {
                let session = requireOwnedUploadSession(
                    await UploadSessions.loadUploadSession(params.uploadId),
                    owner
                );
                if (session.status === 'finalized' && session.result) {
                    await this.uploadQuota.releaseUploadQuota(session);
                    return {
                        uploadId: session.id,
                        kind: session.kind as FileUploadKind,
                        sizeBytes: session.sizeBytes,
                        sha256: session.expectedSha256 ?? '',
                        result: session.result
                    };
                }
                if (session.status !== 'open') {
                    await this.releaseIfNotFinalizing(session);
                    operationUnavailable('fileTransfer.Finalize');
                }
                session = {
                    ...session,
                    expiresAt: Date.now() + tuning.upload.sessionTtlMs,
                    updatedAt: Date.now()
                };
                // Every exit frees the slot (idempotent); a lost claim may allow an extra session
                try {
                    await UploadSessions.saveUploadSession(session);
                    await this.uploadQuota.extendUploadQuota(session);
                    const sha256 = await verifyCompletedUpload(session);
                    const claim = crypto.randomUUID();
                    const ttlSec = Math.max(
                        1,
                        Math.ceil(tuning.upload.sessionTtlMs / 1000)
                    );
                    if (
                        !(await kv.setIfAbsent(
                            finalizeClaimKey(session.id),
                            claim,
                            ttlSec
                        ))
                    ) {
                        await markOutcomeUnknown(session);
                        operationUnavailable('fileTransfer.Finalize');
                    }
                    session = {
                        ...session,
                        status: 'finalizing',
                        updatedAt: Date.now()
                    };
                    await UploadSessions.saveUploadSession(session);
                    try {
                        const result = await this.processCompletedUpload(
                            session,
                            sender
                        );
                        const finalized: UploadSession = {
                            ...session,
                            status: 'finalized',
                            result,
                            updatedAt: Date.now()
                        };
                        await UploadSessions.saveUploadSession(finalized);
                        await removeTempFile(session.id).catch(() => undefined);
                        return {
                            uploadId: session.id,
                            kind: session.kind as FileUploadKind,
                            sizeBytes: session.sizeBytes,
                            sha256,
                            result
                        };
                    } catch (error) {
                        await markOutcomeUnknown(session);
                        await removeTempFile(session.id).catch(() => undefined);
                        throw error;
                    }
                } finally {
                    await this.uploadQuota.releaseUploadQuota(session);
                }
            });
        });
    }

    async processBackgroundUpload(
        input: BackgroundUploadInput
    ): Promise<Record<string, unknown>> {
        return withOrganizationActivity(
            {organizationId: input.organizationId, kind: 'file'},
            async () => {
                const safeName = this.mediaAssets.safeBackgroundName(
                    input.originalName
                );
                if (!safeName) invalidParams('unsupported image type');
                const orgSegment = safeOrgSegment(input.organizationId);
                if (!orgSegment) invalidParams('organization id is invalid');
                const orgDir = path.join(backgroundsPath, orgSegment);
                await fs.mkdir(orgDir, {recursive: true});
                const originalPath = path.join(orgDir, safeName);
                const thumbName = backgroundThumbName(safeName);
                const displayName = backgroundDisplayName(safeName);
                const thumbPath = path.join(orgDir, thumbName);
                const displayPath = path.join(orgDir, displayName);
                try {
                    await writeMetadataStrippedOriginal(
                        input.tempPath,
                        originalPath
                    );
                    await sharp(originalPath)
                        .resize({
                            width: 1920,
                            height: 1080,
                            fit: 'inside',
                            withoutEnlargement: true
                        })
                        .png()
                        .toFile(displayPath);
                    await sharp(originalPath)
                        .resize({width: 150, height: 150, fit: 'cover'})
                        .png()
                        .toFile(thumbPath);
                    return {
                        artifactId: safeName,
                        filename: `${orgSegment}/${safeName}`,
                        thumbnail: `${orgSegment}/${thumbName}`,
                        display: `${orgSegment}/${displayName}`
                    };
                } catch (error) {
                    await Promise.all([
                        fs.unlink(originalPath).catch(() => undefined),
                        fs.unlink(thumbPath).catch(() => undefined),
                        fs.unlink(displayPath).catch(() => undefined)
                    ]);
                    throw error;
                }
            }
        );
    }

    async processReportImageUpload(input: {
        tempPath: string;
        originalName: string;
        reportName: string;
        organizationId: string;
    }): Promise<Record<string, unknown>> {
        const orgSegment = safeOrgSegment(input.organizationId);
        if (!orgSegment) invalidParams('organization id is invalid');

        return withOrganizationActivity(
            {organizationId: input.organizationId, kind: 'file'},
            async () => {
                if (!/^[a-zA-Z0-9_-]+$/.test(input.reportName)) {
                    invalidParams('invalid reportName');
                }
                const ext = path
                    .extname(path.basename(input.originalName))
                    .toLowerCase();
                if (!this.mediaAssets.ALLOWED_REPORT_IMAGE_EXT.has(ext)) {
                    invalidParams('unsupported image type');
                }
                const orgDir = path.join(reportImagesPath, orgSegment);
                await fs.mkdir(orgDir, {recursive: true});
                const wrapped = `report_${input.reportName}_${Date.now()}`;
                const originalName = `${wrapped}${ext}`;
                const thumbnailName = `${wrapped}_thumb${ext}`;
                const originalPath = path.join(orgDir, originalName);
                const thumbnailPath = path.join(orgDir, thumbnailName);
                try {
                    await sharp(input.tempPath)
                        .resize(150, 150, {fit: 'cover'})
                        .toFile(thumbnailPath);
                    await writeMetadataStrippedOriginal(
                        input.tempPath,
                        originalPath
                    );
                    return {
                        artifactId: originalName,
                        original: originalName,
                        thumbnail: thumbnailName
                    };
                } catch (error) {
                    await Promise.all([
                        fs.unlink(originalPath).catch(() => undefined),
                        fs.unlink(thumbnailPath).catch(() => undefined)
                    ]);
                    throw error;
                }
            }
        );
    }

    // A session another finalize is still processing keeps its slot until that finalize ends.
    private async releaseIfNotFinalizing(
        session: UploadSession
    ): Promise<void> {
        if (session.status !== 'finalizing') {
            await this.uploadQuota.releaseUploadQuota(session);
        }
    }

    async cancelFileTransfer(
        params: FileTransferUploadParams,
        sender: Caller
    ): Promise<{cancelled: boolean}> {
        const owner = uploadOwner(sender);
        return withUploadLock(params.uploadId, async () => {
            const session = requireOwnedUploadSession(
                await UploadSessions.loadUploadSession(params.uploadId),
                owner
            );
            if (session.status === 'cancelled') {
                await removeTempFile(session.id);
                await this.uploadQuota.releaseUploadQuota(session);
                return {cancelled: true};
            }
            if (session.status !== 'open') {
                await this.releaseIfNotFinalizing(session);
                throw RpcError.Domain('ResourceConflict', {
                    details: {
                        resourceType: 'file_upload',
                        identifier: params.uploadId
                    }
                });
            }
            if (await kv.get(finalizeClaimKey(session.id))) {
                await markOutcomeUnknown(session);
                await this.uploadQuota.releaseUploadQuota(session);
                operationUnavailable('fileTransfer.Cancel');
            }
            await UploadSessions.saveUploadSession({
                ...session,
                status: 'cancelled',
                updatedAt: Date.now()
            });
            await removeTempFile(session.id);
            await this.uploadQuota.releaseUploadQuota(session);
            return {cancelled: true};
        });
    }

    private async resolveBackgroundArtifact(
        params: FileTransferReadChunkParams,
        sender: Caller
    ): Promise<StoredFileResult> {
        const organizationId = sender.getOrganizationId();
        const orgSegment = organizationId
            ? safeOrgSegment(organizationId)
            : null;
        const safeName = this.mediaAssets.safeBackgroundName(params.artifactId);
        if (!orgSegment || !safeName || safeName !== params.artifactId) {
            invalidParams('invalid background artifact id');
        }
        return resolveKnownFile(
            path.join(backgroundsPath, orgSegment),
            safeName
        );
    }

    private async resolveProfilePictureArtifact(
        params: FileTransferReadChunkParams,
        sender: Caller
    ): Promise<StoredFileResult> {
        if (!isValidPictureUsername(params.artifactId)) {
            invalidParams('invalid profile picture artifact id');
        }
        const userId = await resolvePictureUserId(
            pictureActorFromSender(sender),
            params.artifactId
        );
        await this.profilePictureUser.adoptFlatPictureForRead(
            userId,
            params.artifactId
        );
        const absPath = profilePictureAbsPath(userId);
        return resolveKnownFile(path.dirname(absPath), path.basename(absPath));
    }

    private async resolveDiskArtifact(
        params: FileTransferReadChunkParams,
        sender: Caller
    ): Promise<StoredFileResult> {
        switch (params.kind) {
            case 'backup': {
                const component = getComponent('backup') as
                    | BackupComponent
                    | undefined;
                if (!component) throw RpcError.Unavailable('backup');
                const resolved = await component.resolveFileForTransfer(
                    params.artifactId,
                    sender
                );
                return {...resolved, contentType: 'application/zip'};
            }
            case 'firmware_library':
            case 'firmware_temporary': {
                const resolve =
                    this.uploadKindHandler('firmware').downloads[params.kind];
                const file = await resolve?.(
                    params.artifactId,
                    uploadOwner(sender)
                );
                if (!file)
                    throw RpcError.NotFound(params.kind, params.artifactId);
                return file;
            }
            case 'report_export': {
                if (!REPORT_ARTIFACT_PATTERN.test(params.artifactId)) {
                    invalidParams('invalid report artifact id');
                }
                const userId = sender.getUserId();
                if (
                    !userId ||
                    !(await isExportOwner(
                        params.artifactId,
                        userId,
                        sender.getOrganizationId()
                    ))
                ) {
                    throw RpcError.NotFound(
                        'report_artifact',
                        params.artifactId
                    );
                }
                return resolveKnownFile(emReportsPath, params.artifactId);
            }
            case 'audit_export': {
                if (!AUDIT_ARTIFACT_PATTERN.test(params.artifactId)) {
                    invalidParams('invalid audit artifact id');
                }
                if (
                    !sender.getUserId() ||
                    (await getAuditExportOwner(params.artifactId)) !==
                        sender.getUserId()
                ) {
                    throw RpcError.NotFound(
                        'audit_artifact',
                        params.artifactId
                    );
                }
                return resolveKnownFile(auditLogsPath, params.artifactId);
            }
            case 'visual_asset': {
                const organizationId = sender.getOrganizationId();
                if (!organizationId)
                    invalidParams('organization context required');
                const asset = await getAssetById(
                    organizationId,
                    params.artifactId
                );
                if (!asset)
                    throw RpcError.NotFound('visual_asset', params.artifactId);
                const filePath = resolveAssetDiskPath(asset.file_path);
                if (!filePath)
                    throw RpcError.NotFound('visual_asset', params.artifactId);
                return {
                    filePath,
                    fileName: path.basename(filePath),
                    contentType: asset.content_type,
                    sizeBytes: asset.size_bytes,
                    sha256: asset.sha256
                };
            }
            case 'background':
                return this.resolveBackgroundArtifact(params, sender);
            case 'profile_picture':
                return this.resolveProfilePictureArtifact(params, sender);
            case 'report_image': {
                const ext = path.extname(params.artifactId).toLowerCase();
                if (
                    !/^report_[a-zA-Z0-9_-]+_\d+\.[a-zA-Z0-9]+$/.test(
                        params.artifactId
                    ) ||
                    !this.mediaAssets.ALLOWED_REPORT_IMAGE_EXT.has(ext)
                ) {
                    invalidParams('invalid report image artifact id');
                }
                const orgSegment = safeOrgSegment(sender.getOrganizationId());
                if (!orgSegment) invalidParams('organization id is invalid');
                return resolveKnownFile(
                    path.join(reportImagesPath, orgSegment),
                    params.artifactId
                );
            }
            case 'floor_plan': {
                const match =
                    /^([1-9]\d*):([a-f0-9]{64}\.(?:png|jpg|webp|svg))$/.exec(
                        params.artifactId
                    );
                if (!match) invalidParams('invalid floor plan artifact id');
                return resolveKnownFile(
                    path.join(floorPlanUploadRoot(), match[1]),
                    match[2]
                );
            }
            default:
                return invalidParams('artifact is not disk-backed');
        }
    }

    async readFileTransferChunk(
        params: FileTransferReadChunkParams,
        sender: Caller
    ): Promise<FileTransferReadResult> {
        return withTenantFileActivity(sender.getOrganizationId(), async () => {
            if (params.kind === 'email_asset') {
                return FileTransfer.readEmailAssetChunk(params, sender);
            }
            return FileTransfer.readDiskChunk(
                await this.resolveDiskArtifact(params, sender),
                params
            );
        });
    }

    private static responseSafeChunkBytes(): number {
        const base64Budget = Math.max(
            4,
            tuning.mcp.readMaxBytes - RESPONSE_METADATA_RESERVE_BYTES
        );
        return Math.max(
            1,
            Math.min(
                FILE_TRANSFER_MAX_CHUNK_BYTES,
                Math.floor(base64Budget / 4) * 3
            )
        );
    }

    private static readRange(
        params: FileTransferReadChunkParams,
        sizeBytes: number
    ) {
        const offset = params.offset ?? 0;
        const requested = params.maxBytes ?? DEFAULT_READ_CHUNK_BYTES;
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > sizeBytes) {
            invalidParams('offset is outside the artifact');
        }
        if (
            !Number.isSafeInteger(requested) ||
            requested < 1 ||
            requested > FILE_TRANSFER_MAX_CHUNK_BYTES
        ) {
            invalidParams('maxBytes is outside the supported range');
        }
        return {
            offset,
            length: Math.min(
                requested,
                FileTransfer.responseSafeChunkBytes(),
                sizeBytes - offset
            )
        };
    }

    private static async readDiskChunk(
        artifact: StoredFileResult,
        params: FileTransferReadChunkParams
    ): Promise<FileTransferReadResult> {
        const file = await fs.open(artifact.filePath, 'r');
        try {
            const stat = await file.stat();
            if (!stat.isFile() || stat.size !== artifact.sizeBytes) {
                throw RpcError.Domain('ResourceConflict', {
                    details: {resourceType: 'file_artifact'}
                });
            }
            const range = FileTransfer.readRange(params, stat.size);
            const bytes = Buffer.alloc(range.length);
            const {bytesRead} = await file.read(
                bytes,
                0,
                range.length,
                range.offset
            );
            const chunk = bytes.subarray(0, bytesRead);
            const nextOffset = range.offset + bytesRead;
            return {
                fileName: artifact.fileName,
                contentType: artifact.contentType,
                sizeBytes: stat.size,
                sha256:
                    artifact.sha256 ?? (await computeSha256(artifact.filePath)),
                offset: range.offset,
                nextOffset,
                eof: nextOffset >= stat.size,
                dataBase64: chunk.toString('base64')
            };
        } finally {
            await file.close();
        }
    }

    private static async readEmailAssetChunk(
        params: FileTransferReadChunkParams,
        sender: Caller
    ): Promise<FileTransferReadResult> {
        const organizationId = sender.getOrganizationId();
        const id = Number.parseInt(params.artifactId, 10);
        if (!organizationId || !Number.isSafeInteger(id) || id < 1) {
            invalidParams('invalid email asset id');
        }
        const asset = await getAssetBytes(organizationId, id);
        if (!asset) throw RpcError.NotFound('email_asset', id);
        const range = FileTransfer.readRange(params, asset.bytes.byteLength);
        const bytes = asset.bytes.subarray(
            range.offset,
            range.offset + range.length
        );
        const nextOffset = range.offset + bytes.byteLength;
        return {
            fileName: asset.filename,
            contentType: asset.contentType,
            sizeBytes: asset.bytes.byteLength,
            sha256: crypto
                .createHash('sha256')
                .update(asset.bytes)
                .digest('hex'),
            offset: range.offset,
            nextOffset,
            eof: nextOffset >= asset.bytes.byteLength,
            dataBase64: bytes.toString('base64')
        };
    }
}
