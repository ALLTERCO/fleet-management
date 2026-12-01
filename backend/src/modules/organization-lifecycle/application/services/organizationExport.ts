import {createHash} from 'node:crypto';
import {type BigIntStats, constants, createReadStream} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {exportStatementTimeoutMs} from '@platform/database/PostgresProvider';
import RpcError from '@platform/rpc/types/RpcError';
import {
    backgroundsPath,
    emReportsPath,
    profilePicturesPath,
    reportImagesPath
} from '@platform/web/utils/webUploadPaths.util';
import Ajv from 'ajv';

import {canManageOrganizationSettings} from '../../../identity-access/application/services/authz/evaluator/policies';
import {ZitadelService} from '../../../identity-access/application/utils/zitadel';
import {resolveAssetDiskPath} from '../../../places-dashboards/application/services/asset/placesDashboardsAssetPaths.service';
import {floorPlanUploadRoot} from '../../../places-dashboards/application/services/placesDashboardsFloorPlanPaths.service';
import {profilePictureAbsPath} from '../../../places-dashboards/application/services/uploads/profilePicturePath';
import {
    organizationExportDatasetSchema,
    readOrganizationExportSnapshot,
    sanitizeOrganizationExportLine
} from '../../adapters/repositories/organizationExportRepository';
import {type OrganizationExportDataset} from '../types/organizationLifecycleExportRepository.types';
import {
    localFileReference,
    referencedFiles
} from '../utils/organizationLifecycleExport.util';
import {ORGANIZATION_EXPORT_BACKUP_DATASETS} from '../utils/organizationLifecycleExportBackups.util';
import {ORGANIZATION_EXPORT_DATASETS} from '../utils/organizationLifecycleExportRepository.util';
import {OrganizationExportBackups} from './organizationExportBackups';

import type {Caller} from '@platform/rpc/Caller';
import type {
    OrganizationExportAssetSource,
    OrganizationExportInput
} from '../types/organizationLifecycleExport.types';
import type {ReferenceDirectories} from '../types/organizationLifecycleExportServices.types';

interface OrganizationExportCheckpoint {
    status: 'complete';
    directory: string;
    manifestPath: string;
    organizationId: string;
    actorUserId: string;
}

/** One dataset file's running digest while the export appends to it. */
interface DatasetState {
    hash: ReturnType<typeof createHash>;
    bytes: number;
    count: number;
}

function actor(sender: Caller): {
    organizationId: string;
    actorUserId: string;
} {
    const organizationId = sender.getOrganizationId();
    const actorUserId = sender.getUserId();
    if (
        !sender.isAuthenticated() ||
        sender.isTrusted() ||
        sender.getPrincipalType() !== 'user' ||
        sender.hasCredentialBoundary() ||
        sender.getCredentialId() ||
        !organizationId ||
        !actorUserId ||
        !canManageOrganizationSettings(sender)
    ) {
        throw RpcError.PermissionDenied(sender.isAuthenticated());
    }
    return {organizationId, actorUserId};
}

async function verifyDataset(
    filename: string,
    expected: {bytes: number; sha256: string},
    signal: AbortSignal
): Promise<void> {
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(filename, {signal})) {
        bytes += chunk.length;
        hash.update(chunk);
    }
    if (bytes !== expected.bytes || hash.digest('hex') !== expected.sha256) {
        throw new Error('organization_export_verification_failed');
    }
}

async function copyAsset(input: {
    source: OrganizationExportAssetSource;
    organizationId: string;
    directory: string;
    signal: AbortSignal;
}): Promise<{bytes: number; sha256: string}> {
    const {source} = input;
    const tenantPath = input.organizationId.replace(/[^a-zA-Z0-9._-]/g, '_');
    const expectedPrefix = `/uploads/visual-assets/${tenantPath}/library/`;
    const isReport = source.kind === 'report';
    const isFloorplan = source.kind === 'floorplan';
    const localRoot =
        source.kind === 'background'
            ? path.join(backgroundsPath, tenantPath)
            : source.kind === 'report-image'
              ? path.join(reportImagesPath, tenantPath)
              : source.kind === 'profile'
                ? profilePicturesPath
                : null;
    const locationId = source.id.slice('floorplan-'.length);
    const sourcePath = localRoot
        ? source.file_path
        : isReport
          ? path.join(emReportsPath, path.basename(source.file_path))
          : isFloorplan
            ? path.join(
                  floorPlanUploadRoot(),
                  locationId,
                  path.basename(source.file_path)
              )
            : resolveAssetDiskPath(source.file_path);
    const validLocation = localRoot
        ? path.dirname(source.file_path) === localRoot &&
          new RegExp(`^${source.kind}-[0-9a-f]{64}$`).test(source.id) &&
          tenantPath === input.organizationId
        : isReport
          ? /^report-[1-9][0-9]*$/.test(source.id) &&
            /^(uploads\/reports\/)?[^/\\]+$/.test(source.file_path) &&
            !['.', '..'].includes(source.file_path)
          : isFloorplan
            ? /^floorplan-[1-9][0-9]*$/.test(source.id) &&
              source.file_path ===
                  `/uploads/floor-plans/${locationId}/${path.basename(source.file_path)}` &&
              new RegExp(`^${source.sha256}\\.(png|jpg|webp|svg)$`).test(
                  path.basename(source.file_path)
              )
            : source.file_path.startsWith(expectedPrefix) &&
              path.basename(source.file_path) ===
                  source.file_path.slice(expectedPrefix.length) &&
              /^[0-9a-f-]{36}$/.test(source.id);
    if (
        !sourcePath ||
        !validLocation ||
        (!isReport &&
            !localRoot &&
            (!source.sha256 ||
                !/^[0-9a-f]{64}$/.test(source.sha256) ||
                !Number.isSafeInteger(source.size_bytes) ||
                source.size_bytes === null ||
                source.size_bytes < 1)) ||
        (await fs.realpath(sourcePath)) !== sourcePath
    ) {
        throw new Error('organization_export_invalid_asset');
    }
    const original = await fs.open(
        sourcePath,
        constants.O_RDONLY | constants.O_NOFOLLOW
    );
    try {
        const before = await original.stat({bigint: true});
        if (
            !before.isFile() ||
            (source.size_bytes !== null &&
                before.size !== BigInt(source.size_bytes))
        ) {
            throw new Error('organization_export_changed_asset');
        }
        const hash = createHash('sha256');
        let bytes = 0;
        const buffer = Buffer.alloc(64 * 1024);
        const destination = await fs.open(
            path.join(input.directory, 'files', source.id),
            'wx',
            0o600
        );
        try {
            for (;;) {
                input.signal.throwIfAborted();
                const {bytesRead} = await original.read(
                    buffer,
                    0,
                    buffer.length,
                    null
                );
                if (bytesRead === 0) break;
                const chunk = buffer.subarray(0, bytesRead);
                bytes += bytesRead;
                hash.update(chunk);
                await destination.writeFile(chunk);
            }
            await destination.sync();
        } finally {
            await destination.close();
        }
        const after = await original.stat({bigint: true});
        const sha256 = hash.digest('hex');
        if (
            before.size !== after.size ||
            before.mtimeNs !== after.mtimeNs ||
            before.ctimeNs !== after.ctimeNs ||
            BigInt(bytes) !== before.size ||
            (source.sha256 !== null && sha256 !== source.sha256)
        ) {
            throw new Error('organization_export_changed_asset');
        }
        await verifyDataset(
            path.join(input.directory, 'files', source.id),
            {bytes, sha256},
            input.signal
        );
        return {bytes, sha256};
    } finally {
        await original.close();
    }
}

// One marker file per reference, named by its hash; the first writer wins.
async function recordPath(
    root: string,
    reference: string,
    content: string
): Promise<void> {
    const filename = path.join(
        root,
        createHash('sha256').update(reference).digest('hex')
    );
    try {
        await fs.writeFile(filename, content, {flag: 'wx', mode: 0o600});
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
}

// Inventory rows map references to exported files; other rows note theirs.
async function recordRowReferences(
    dataset: string,
    lines: readonly string[],
    {referencesDirectory, fileMapDirectory}: ReferenceDirectories
): Promise<void> {
    for (const line of lines) {
        const row = JSON.parse(line);
        if (dataset === 'file-inventory') {
            for (const reference of [
                row.path,
                row.sourcePath,
                ...(row.source === 'visual' ? [`/api/assets/${row.id}`] : [])
            ]) {
                if (typeof reference !== 'string') continue;
                const normalized = localFileReference(reference);
                if (normalized)
                    await recordPath(fileMapDirectory, normalized, row.path);
            }
        } else if (dataset !== 'file-references')
            for (const reference of referencedFiles(row))
                await recordPath(referencesDirectory, reference, reference);
    }
}

// Streams a database email asset to its file, checking recorded size and hash.
async function writeEmailAsset({
    source,
    chunks,
    filename,
    signal,
    checkAuthority
}: {
    source: {sha256: string; size_bytes: number};
    chunks: AsyncIterable<Buffer>;
    filename: string;
    signal: AbortSignal;
    checkAuthority(): Promise<void>;
}): Promise<{bytes: number; sha256: string}> {
    const destination = await fs.open(filename, 'wx', 0o600);
    const hash = createHash('sha256');
    let bytes = 0;
    try {
        for await (const chunk of chunks) {
            await checkAuthority();
            bytes += chunk.length;
            if (bytes > source.size_bytes)
                throw new Error('organization_export_email_changed');
            await destination.writeFile(chunk);
            hash.update(chunk);
        }
        await destination.sync();
    } finally {
        await destination.close();
    }
    const sha256 = hash.digest('hex');
    if (bytes !== source.size_bytes || sha256 !== source.sha256) {
        throw new Error('organization_export_email_changed');
    }
    await verifyDataset(filename, {bytes, sha256}, signal);
    return {bytes, sha256};
}

// Attributes each referenced file to an exported one; drops the working dirs.
async function writeFileReferences(
    {referencesDirectory, fileMapDirectory}: ReferenceDirectories,
    checkAuthority: () => Promise<void>,
    append: (dataset: string, lines: readonly string[]) => Promise<void>
): Promise<void> {
    const references = await fs.opendir(referencesDirectory);
    for await (const entry of references) {
        await checkAuthority();
        const reference = await fs.readFile(
            path.join(referencesDirectory, entry.name),
            'utf8'
        );
        let file: string;
        try {
            file = await fs.readFile(
                path.join(fileMapDirectory, entry.name),
                'utf8'
            );
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                throw new Error(
                    'organization_export_unattributed_file_reference'
                );
            throw error;
        }
        await append('file-references', [
            JSON.stringify({sourcePath: reference, file})
        ]);
    }
    await fs.rm(referencesDirectory, {recursive: true});
    await fs.rm(fileMapDirectory, {recursive: true});
}

// Write schema, check row count against the DB snapshot, verify the file; returns the dataset list.
async function writeDatasetSchemas({
    directory,
    states,
    snapshotCounts,
    signal,
    checkAuthority
}: {
    directory: string;
    states: ReadonlyMap<string, DatasetState>;
    snapshotCounts: Readonly<Record<string, number>>;
    signal: AbortSignal;
    checkAuthority(): Promise<void>;
}) {
    const datasets = [];
    for (const [dataset, state] of states) {
        await checkAuthority();
        if (
            dataset in snapshotCounts &&
            dataset !== 'file-inventory' &&
            state.count !== snapshotCounts[dataset]
        ) {
            throw new Error('organization_export_count_mismatch');
        }
        const schemaPath = `schemas/${dataset}.json`;
        const schema = JSON.stringify(
            organizationExportDatasetSchema(dataset),
            null,
            2
        );
        await fs.writeFile(path.join(directory, schemaPath), schema, {
            flag: 'wx',
            mode: 0o600
        });
        const digest = {
            id: dataset,
            schemaPath,
            schemaBytes: Buffer.byteLength(schema),
            schemaSha256: createHash('sha256').update(schema).digest('hex'),
            schemaVersion: 1,
            path: `datasets/${dataset}.ndjson`,
            count: state.count,
            bytes: state.bytes,
            sha256: state.hash.digest('hex')
        };
        await verifyDataset(path.join(directory, digest.path), digest, signal);
        datasets.push(digest);
    }
    return datasets;
}

/** What OrganizationExport offers its takers. */
interface OrganizationExportContract
    extends Pick<OrganizationExport, 'prepareOrganizationExport'> {}

/** Builds a verified, private staging directory holding one organization's export. */
@Injectable()
export class OrganizationExport implements OrganizationExportContract {
    public constructor(
        private readonly backups: OrganizationExportBackups,
        private readonly zitadel: ZitadelService
    ) {}
    async prepareOrganizationExport(
        input: OrganizationExportInput
    ): Promise<OrganizationExportCheckpoint> {
        input.signal.throwIfAborted();
        const timeout = exportStatementTimeoutMs();
        if (timeout < 1)
            throw new Error('organization_export_requires_bounded_settings');
        input = {
            ...input,
            signal: AbortSignal.any([
                input.signal,
                AbortSignal.timeout(timeout)
            ])
        };
        const admitted = actor(input.sender);
        const checkAuthority = async () => {
            input.signal.throwIfAborted();
            const current = actor(await input.refreshSender());
            if (
                current.organizationId !== admitted.organizationId ||
                current.actorUserId !== admitted.actorUserId
            ) {
                throw RpcError.PermissionDenied(true);
            }
            input.signal.throwIfAborted();
        };
        await checkAuthority();
        const parent = await fs.realpath(input.stagingParent);
        const parentStat = await fs.stat(parent);
        if (
            !parentStat.isDirectory() ||
            parentStat.uid !== process.getuid?.() ||
            (parentStat.mode & 0o077) !== 0
        ) {
            throw new Error('organization_export_private_parent_required');
        }
        const directory = await fs.mkdtemp(
            path.join(parent, 'organization-export-')
        );
        try {
            await fs.chmod(directory, 0o700);
            await fs.mkdir(path.join(directory, 'datasets'), {mode: 0o700});
            await fs.mkdir(path.join(directory, 'files'), {mode: 0o700});
            await fs.mkdir(path.join(directory, 'schemas'), {mode: 0o700});
            const referencesDirectory = path.join(directory, '.references');
            const fileMapDirectory = path.join(directory, '.file-map');
            await fs.mkdir(referencesDirectory, {mode: 0o700});
            await fs.mkdir(fileMapDirectory, {mode: 0o700});
            const referenceDirectories = {
                referencesDirectory,
                fileMapDirectory
            };
            const schemaValidator = new Ajv({
                strict: false,
                validateFormats: false
            });
            const validators = new Map<
                string,
                ReturnType<typeof schemaValidator.compile>
            >();
            const states = new Map<string, DatasetState>();
            let totalRows = 0;
            for (const dataset of [
                ...ORGANIZATION_EXPORT_DATASETS,
                ...ORGANIZATION_EXPORT_BACKUP_DATASETS,
                'file-references',
                'file-inventory',
                'members-human',
                'members-machine',
                'provider-authorizations'
            ]) {
                validators.set(
                    dataset,
                    schemaValidator.compile(
                        organizationExportDatasetSchema(dataset)
                    )
                );
                await fs.writeFile(
                    path.join(directory, 'datasets', `${dataset}.ndjson`),
                    '',
                    {flag: 'wx', mode: 0o600}
                );
                states.set(dataset, {
                    hash: createHash('sha256'),
                    bytes: 0,
                    count: 0
                });
            }
            const append = async (
                dataset: string,
                lines: readonly string[]
            ) => {
                await checkAuthority();
                const state = states.get(dataset);
                if (!state)
                    throw new Error('organization_export_unknown_dataset');
                const validate = validators.get(dataset);
                if (
                    !validate ||
                    lines.some((line) => !validate(JSON.parse(line)))
                )
                    throw new Error('organization_export_schema_mismatch');
                await recordRowReferences(dataset, lines, referenceDirectories);
                totalRows += lines.length;
                if (
                    tuning.report.maxRows > 0 &&
                    totalRows > tuning.report.maxRows
                ) {
                    throw new Error('organization_export_budget_exceeded');
                }
                const content = lines.map((line) => `${line}\n`).join('');
                await fs.appendFile(
                    path.join(directory, 'datasets', `${dataset}.ndjson`),
                    content
                );
                state.hash.update(content);
                state.bytes += Buffer.byteLength(content);
                state.count += lines.length;
            };
            const planPath = path.join(directory, '.asset-sources.ndjson');
            await fs.writeFile(planPath, '', {flag: 'wx', mode: 0o600});
            let assetCount = 0;
            let assetBytes = 0;
            const filesStartedAt = new Date().toISOString();
            const sqlSnapshot = await readOrganizationExportSnapshot({
                organizationId: admitted.organizationId,
                actorUserId: admitted.actorUserId,
                signal: input.signal,
                checkAuthority,
                consume: (dataset: OrganizationExportDataset, lines) =>
                    append(dataset, lines),
                consumeEmailAsset: async (source, chunks) => {
                    if (
                        !/^email-[1-9][0-9]*$/.test(source.id) ||
                        !/^[0-9a-f]{64}$/.test(source.sha256) ||
                        !Number.isSafeInteger(source.size_bytes) ||
                        source.size_bytes < 1
                    ) {
                        throw new Error('organization_export_invalid_asset');
                    }
                    const {bytes, sha256} = await writeEmailAsset({
                        source,
                        chunks,
                        filename: path.join(directory, 'files', source.id),
                        signal: input.signal,
                        checkAuthority
                    });
                    await append('file-inventory', [
                        JSON.stringify({
                            id: source.id,
                            path: `files/${source.id}`,
                            bytes,
                            sha256,
                            source: 'postgres-email'
                        })
                    ]);
                    assetCount++;
                    assetBytes += bytes;
                },
                consumeAssets: async (assets) => {
                    await fs.appendFile(
                        planPath,
                        assets
                            .map((asset) => `${JSON.stringify(asset)}\n`)
                            .join('')
                    );
                }
            });
            const planStream = createReadStream(planPath, {
                signal: input.signal
            });
            try {
                for await (const line of createInterface({
                    input: planStream,
                    crlfDelay: Infinity
                })) {
                    await checkAuthority();
                    const source: OrganizationExportAssetSource =
                        JSON.parse(line);
                    const copied = await copyAsset({
                        source,
                        organizationId: admitted.organizationId,
                        directory,
                        signal: input.signal
                    });
                    assetBytes += copied.bytes;
                    await append('file-inventory', [
                        JSON.stringify({
                            id: source.id,
                            path: `files/${source.id}`,
                            ...copied,
                            source: source.kind ?? 'visual',
                            sourcePath:
                                source.kind === 'report'
                                    ? `/uploads/reports/${path.basename(source.file_path)}`
                                    : source.file_path
                        })
                    ]);
                    assetCount++;
                }
            } finally {
                planStream.destroy();
            }
            await fs.unlink(planPath);
            if (
                assetCount !==
                sqlSnapshot.datasets['visual-assets'] +
                    sqlSnapshot.datasets['report-instances'] +
                    sqlSnapshot.datasets['email-assets'] +
                    sqlSnapshot.datasets['floor-plan-assets']
            )
                throw new Error('organization_export_asset_count_mismatch');
            const copyLocalAsset = async (
                sourcePath: string,
                kind: 'background' | 'report-image' | 'profile',
                ownerUserId?: string
            ) => {
                await checkAuthority();
                const id = `${kind}-${createHash('sha256')
                    .update(ownerUserId ?? admitted.organizationId)
                    .update('\0')
                    .update(path.basename(sourcePath))
                    .digest('hex')}`;
                const copied = await copyAsset({
                    source: {
                        id,
                        file_path: sourcePath,
                        sha256: null,
                        size_bytes: null,
                        kind
                    },
                    organizationId: admitted.organizationId,
                    directory,
                    signal: input.signal
                });
                await append('file-inventory', [
                    JSON.stringify({
                        id,
                        path: `files/${id}`,
                        ...copied,
                        source: kind,
                        sourcePath: `/uploads/${kind === 'background' ? 'backgrounds' : kind === 'report-image' ? 'reportImages' : 'profilePics'}/${kind === 'profile' ? '' : `${admitted.organizationId}/`}${path.basename(sourcePath)}`,
                        ...(ownerUserId ? {ownerUserId} : {})
                    })
                ]);
                assetCount++;
                assetBytes += copied.bytes;
            };
            for (const [root, kind] of [
                [backgroundsPath, 'background'],
                [reportImagesPath, 'report-image']
            ] as const) {
                if (
                    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(
                        admitted.organizationId
                    ) ||
                    admitted.organizationId.includes('..')
                )
                    throw new Error(
                        'organization_export_ambiguous_media_scope'
                    );
                const folder = path.join(root, admitted.organizationId);
                let before: BigIntStats;
                try {
                    before = await fs.lstat(folder, {bigint: true});
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                        continue;
                    throw error;
                }
                if (
                    !before.isDirectory() ||
                    (await fs.realpath(folder)) !== folder
                )
                    throw new Error('organization_export_invalid_asset');
                const entries = await fs.opendir(folder);
                for await (const entry of entries) {
                    await checkAuthority();
                    if (!entry.isFile())
                        throw new Error('organization_export_invalid_asset');
                    await copyLocalAsset(path.join(folder, entry.name), kind);
                }
                const after = await fs.lstat(folder, {bigint: true});
                if (
                    before.mtimeNs !== after.mtimeNs ||
                    before.ctimeNs !== after.ctimeNs
                )
                    throw new Error('organization_export_changed_asset');
            }

            const backups = await this.backups.readOrganizationExportBackups({
                organizationId: admitted.organizationId,
                signal: input.signal,
                checkAuthority,
                consume: append
            });
            const providers = [];
            for (const kind of ['human', 'machine'] as const) {
                const identityDirectory = path.join(
                    directory,
                    `.members-${kind}`
                );
                await fs.mkdir(identityDirectory, {mode: 0o700});
                const startedAt = new Date().toISOString();
                let offset = 0;
                let expectedTotal: string | undefined;
                let expectedSequence: string | undefined;
                for (;;) {
                    await checkAuthority();
                    const page =
                        await this.zitadel.listOrganizationExportMembersPage({
                            organizationId: admitted.organizationId,
                            kind,
                            offset,
                            expectedTotal,
                            expectedSequence,
                            includeDetails: true,
                            signal: input.signal
                        });
                    expectedTotal = page.total;
                    expectedSequence = page.sequence;
                    for (const member of page.members) {
                        const identityPath = path.join(
                            identityDirectory,
                            createHash('sha256')
                                .update(member.userId)
                                .digest('hex')
                        );
                        try {
                            await fs.writeFile(identityPath, '', {
                                flag: 'wx',
                                mode: 0o600
                            });
                        } catch (error) {
                            if (
                                (error as NodeJS.ErrnoException).code ===
                                'EEXIST'
                            ) {
                                throw new Error(
                                    'organization_export_duplicate_member'
                                );
                            }
                            throw error;
                        }
                    }
                    if (kind === 'human')
                        for (const member of page.members) {
                            const picturePath = profilePictureAbsPath(
                                member.userId
                            );
                            try {
                                await fs.lstat(picturePath);
                            } catch (error) {
                                if (
                                    (error as NodeJS.ErrnoException).code ===
                                    'ENOENT'
                                )
                                    continue;
                                throw error;
                            }
                            await copyLocalAsset(
                                picturePath,
                                'profile',
                                member.userId
                            );
                        }
                    await append(
                        `members-${kind}`,
                        page.members.map((member) =>
                            sanitizeOrganizationExportLine(
                                `members-${kind}`,
                                JSON.stringify(member)
                            )
                        )
                    );
                    if (page.nextOffset === null) break;
                    if (page.nextOffset <= offset)
                        throw new Error(
                            'organization_export_provider_not_advancing'
                        );
                    offset = page.nextOffset;
                }
                if (
                    String(states.get(`members-${kind}`)?.count) !==
                    expectedTotal
                )
                    throw new Error(
                        'organization_export_member_count_mismatch'
                    );
                await fs.rm(identityDirectory, {recursive: true});
                providers.push({
                    kind,
                    startedAt,
                    completedAt: new Date().toISOString(),
                    total: expectedTotal,
                    sequence: expectedSequence,
                    atomic: false
                });
            }
            const authorizationIdentities = path.join(
                directory,
                '.authorizations'
            );
            await fs.mkdir(authorizationIdentities, {mode: 0o700});
            let authorizationOffset = 0,
                authorizationTotal: string | undefined;
            const authorizationsStartedAt = new Date().toISOString();
            for (;;) {
                await checkAuthority();
                const page =
                    await this.zitadel.listOrganizationFleetAuthorizationsPage({
                        organizationId: admitted.organizationId,
                        offset: authorizationOffset,
                        expectedTotal: authorizationTotal,
                        signal: input.signal
                    });
                authorizationTotal = page.total;
                for (const grant of page.authorizations) {
                    const idPath = path.join(
                        authorizationIdentities,
                        createHash('sha256').update(grant.id).digest('hex')
                    );
                    try {
                        await fs.writeFile(idPath, '', {
                            flag: 'wx',
                            mode: 0o600
                        });
                    } catch (error) {
                        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
                            throw new Error(
                                'organization_export_duplicate_authorization'
                            );
                        throw error;
                    }
                }
                await append(
                    'provider-authorizations',
                    page.authorizations.map((grant) =>
                        sanitizeOrganizationExportLine(
                            'provider-authorizations',
                            JSON.stringify(grant)
                        )
                    )
                );
                if (page.nextOffset === null) break;
                if (page.nextOffset <= authorizationOffset)
                    throw new Error(
                        'organization_export_provider_not_advancing'
                    );
                authorizationOffset = page.nextOffset;
            }
            if (
                String(states.get('provider-authorizations')?.count) !==
                authorizationTotal
            )
                throw new Error(
                    'organization_export_authorization_count_mismatch'
                );
            await fs.rm(authorizationIdentities, {recursive: true});
            const authorizationSnapshot = {
                startedAt: authorizationsStartedAt,
                completedAt: new Date().toISOString(),
                total: authorizationTotal,
                atomic: false
            };
            await writeFileReferences(
                referenceDirectories,
                checkAuthority,
                append
            );
            const datasets = await writeDatasetSchemas({
                directory,
                states,
                snapshotCounts: sqlSnapshot.datasets,
                signal: input.signal,
                checkAuthority
            });
            await checkAuthority();
            const manifestPath = path.join(directory, 'manifest.json');
            await fs.writeFile(
                manifestPath,
                JSON.stringify(
                    {
                        schemaVersion: 1,
                        complete: true,
                        status: 'complete',
                        ...admitted,
                        customerContentMayContainSecrets: true,
                        redactions: [
                            'known credential fields and credential-bearing URLs',
                            'platform-managed secret stores and backup authentication/key material'
                        ],
                        datasets,
                        snapshots: {
                            postgres: sqlSnapshot,
                            backups,
                            provider: providers,
                            providerAuthorizations: authorizationSnapshot,
                            files: {
                                startedAt: filesStartedAt,
                                completedAt: new Date().toISOString(),
                                count: assetCount,
                                bytes: assetBytes,
                                atomic: false
                            }
                        },
                        omissions: [
                            'platform credentials, tokens, MFA, sessions and private keys',
                            'inaccessible private automations',
                            'unowned and other-tenant data',
                            'global legacy files without attributable ownership; referenced unresolved files block completion',
                            'external provider-hosted avatar bytes and external identity-provider attributes',
                            'full raw backup ZIPs, authentication, certificates/private keys, BLE bondings and Matter fabric material'
                        ],
                        reconnectionRequired: true,
                        disasterRecovery: false
                    },
                    null,
                    2
                ),
                {flag: 'wx', mode: 0o600}
            );
            await checkAuthority();
            return {
                status: 'complete',
                directory,
                manifestPath,
                ...admitted
            };
        } catch (error) {
            try {
                await fs.rm(directory, {recursive: true, force: true});
            } catch (cleanupError) {
                throw new AggregateError(
                    [error, cleanupError],
                    'organization_export_cleanup_failed'
                );
            }
            throw error;
        }
    }
}
