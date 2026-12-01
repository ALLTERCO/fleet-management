import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {addAbortSignal, Readable} from 'node:stream';
import {crc32, createInflateRaw} from 'node:zlib';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {REGISTRY_FOLDER} from '@platform/rpc/services/Registry';
import AdmZip from 'adm-zip';

import {sanitizeOrganizationExportLine} from '../../adapters/repositories/organizationExportRepository';
import {
    backupSection,
    ORGANIZATION_EXPORT_BACKUP_DATASETS
} from '../utils/organizationLifecycleExportBackups.util';
import {BackupArchive} from './backup/backupArchive';

import type {ParsedBackupArchive} from '../types/organizationLifecycleBackup.types';

const ORGANIZATION_BACKUP_DIRECTORY = path.resolve(
    __dirname,
    '../../../../../data/backups'
);

interface BackupExportInput {
    organizationId: string;
    signal: AbortSignal;
    checkAuthority(): Promise<void>;
    consume(
        dataset: (typeof ORGANIZATION_EXPORT_BACKUP_DATASETS)[number],
        lines: readonly string[]
    ): Promise<void>;
}

async function readOrganizationBackupFile(
    filename: string,
    maxBytes: number,
    signal: AbortSignal
): Promise<{bytes: Buffer; sha256: string}> {
    signal.throwIfAborted();
    if ((await fs.realpath(filename)) !== filename)
        throw new Error('organization_export_invalid_backup_path');
    const handle = await fs.open(
        filename,
        constants.O_RDONLY | constants.O_NOFOLLOW
    );
    try {
        const before = await handle.stat({bigint: true});
        if (!before.isFile() || before.size > BigInt(maxBytes))
            throw new Error('organization_export_backup_budget_exceeded');
        const bytes = Buffer.alloc(Number(before.size));
        const hash = createHash('sha256');
        let offset = 0;
        while (offset < bytes.length) {
            signal.throwIfAborted();
            const result = await handle.read(
                bytes,
                offset,
                Math.min(64 * 1024, bytes.length - offset),
                offset
            );
            if (!result.bytesRead)
                throw new Error('organization_export_backup_changed');
            hash.update(bytes.subarray(offset, offset + result.bytesRead));
            offset += result.bytesRead;
        }
        const after = await handle.stat({bigint: true});
        if (
            before.size !== after.size ||
            before.mtimeNs !== after.mtimeNs ||
            before.ctimeNs !== after.ctimeNs
        )
            throw new Error('organization_export_backup_changed');
        return {bytes, sha256: hash.digest('hex')};
    } finally {
        await handle.close();
    }
}

async function inflateBackupMember(
    entry: AdmZip.IZipEntry,
    signal: AbortSignal
): Promise<Buffer> {
    if (entry.header.flags & 1)
        throw new Error('organization_export_encrypted_backup');
    const cap = tuning.backup.importMaxMemberBytes;
    if (entry.header.size > cap)
        throw new Error('organization_export_backup_budget_exceeded');
    const compressed = entry.getCompressedData();
    let bytes: Buffer;
    if (entry.header.method === 0) bytes = compressed;
    else if (entry.header.method === 8) {
        const source = Readable.from([compressed]);
        const inflater = addAbortSignal(
            signal,
            createInflateRaw({chunkSize: 64 * 1024})
        );
        const chunks: Buffer[] = [];
        let size = 0;
        source.pipe(inflater);
        try {
            for await (const chunk of inflater) {
                signal.throwIfAborted();
                const buffer = Buffer.from(chunk);
                size += buffer.length;
                if (size > cap)
                    throw new Error(
                        'organization_export_backup_budget_exceeded'
                    );
                chunks.push(buffer);
            }
            bytes = Buffer.concat(chunks, size);
        } finally {
            source.destroy();
            inflater.destroy();
        }
    } else
        throw new Error('organization_export_unsupported_backup_compression');
    if (
        bytes.length > cap ||
        bytes.length !== entry.header.size ||
        crc32(bytes) !== entry.header.crc >>> 0
    )
        throw new Error('organization_export_backup_corrupt');
    return bytes;
}

/** What OrganizationExportBackups offers its takers. */
interface OrganizationExportBackupsContract
    extends Pick<
        OrganizationExportBackups,
        'projectOrganizationBackupArchive' | 'readOrganizationExportBackups'
    > {}

/** Projects the organization's captured backups into the export's backup datasets. */
@Injectable()
export class OrganizationExportBackups
    implements OrganizationExportBackupsContract
{
    public constructor(private readonly backupArchive: BackupArchive) {}

    async projectOrganizationBackupArchive(input: {
        id: string;
        bytes: Buffer;
        signal: AbortSignal;
        consume(line: string): Promise<void>;
    }): Promise<{
        count: number;
        sections: string[];
        identity: ParsedBackupArchive;
    }> {
        input.signal.throwIfAborted();
        if (
            input.bytes.length >
            Math.max(
                tuning.backup.importMaxBytes,
                tuning.backup.captureMaxBytes
            )
        )
            throw new Error('organization_export_backup_budget_exceeded');
        const zip = new AdmZip(input.bytes);
        const entries = zip.getEntries();
        if (!entries.length || entries.length > tuning.backup.importMaxMembers)
            throw new Error('organization_export_backup_budget_exceeded');
        const seen = new Set<string>();
        const sections = new Set<string>();
        let total = 0,
            count = 0;
        for (const entry of entries) {
            input.signal.throwIfAborted();
            const name = entry.entryName;
            if (
                !name ||
                name.includes('\\') ||
                name.startsWith('/') ||
                name.split('/').some((part) => part === '.' || part === '..') ||
                seen.has(name.toLowerCase())
            )
                throw new Error('organization_export_invalid_backup_member');
            seen.add(name.toLowerCase());
            if (entry.isDirectory) continue;
            const section = backupSection(name);
            const data = await inflateBackupMember(entry, input.signal);
            total += data.length;
            if (total > tuning.backup.importMaxUncompressedBytes)
                throw new Error('organization_export_backup_budget_exceeded');
            if (!section) continue;
            sections.add(section.section);
            const text = data.toString('utf8');
            if (!Buffer.from(text).equals(data))
                throw new Error('organization_export_invalid_backup_text');
            const envelope = JSON.stringify({
                backup_id: input.id,
                member: name,
                ...section
            });
            const content =
                section.format === 'json' ? text.trim() : JSON.stringify(text);
            await input.consume(
                sanitizeOrganizationExportLine(
                    'backup-public-content',
                    `${envelope.slice(0, -1)},"content":${content}}`
                )
            );
            count++;
        }
        // All members were size/CRC verified before reusing the identity-only validator.
        const identity = await this.backupArchive.parseAndValidateBackupArchive(
            input.bytes,
            Math.max(
                tuning.backup.importMaxBytes,
                tuning.backup.captureMaxBytes
            )
        );
        input.signal.throwIfAborted();
        return {count, sections: [...sections], identity};
    }

    async readOrganizationExportBackups(input: BackupExportInput): Promise<{
        startedAt: string;
        completedAt: string;
        count: number;
        contentCount: number;
        metadataSha256: string | null;
        atomic: false;
    }> {
        const startedAt = new Date().toISOString();
        await input.checkAuthority();
        const registryPath = path.join(REGISTRY_FOLDER, 'backups.json');
        let snapshot: Awaited<ReturnType<typeof readOrganizationBackupFile>>;
        try {
            snapshot = await readOrganizationBackupFile(
                registryPath,
                tuning.backup.importMaxUncompressedBytes,
                input.signal
            );
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                return {
                    startedAt,
                    completedAt: new Date().toISOString(),
                    count: 0,
                    contentCount: 0,
                    metadataSha256: null,
                    atomic: false
                };
            throw error;
        }
        const registry: unknown = JSON.parse(snapshot.bytes.toString('utf8'));
        if (
            !registry ||
            typeof registry !== 'object' ||
            Array.isArray(registry)
        )
            throw new Error('organization_export_invalid_backup_registry');
        let count = 0,
            contentCount = 0;
        const scopedRegistryHash = createHash('sha256');
        for (const [id, value] of Object.entries(registry)) {
            input.signal.throwIfAborted();
            if (!value || typeof value !== 'object' || Array.isArray(value))
                throw new Error('organization_export_invalid_backup_registry');
            const record = value as Record<string, unknown>;
            if (record.organizationId !== input.organizationId) continue;
            await input.checkAuthority();
            if (
                !/^[A-Za-z0-9][\w.-]*$/.test(id) ||
                id.includes('..') ||
                record.id !== id ||
                !Number.isSafeInteger(record.fileSize)
            )
                throw new Error('organization_export_invalid_backup_record');
            const file = await readOrganizationBackupFile(
                path.join(ORGANIZATION_BACKUP_DIRECTORY, `${id}.zip`),
                Math.max(
                    tuning.backup.importMaxBytes,
                    tuning.backup.captureMaxBytes
                ),
                input.signal
            );
            const integrity = record.integrity as
                | Record<string, unknown>
                | undefined;
            if (
                file.bytes.length !== record.fileSize ||
                (integrity &&
                    (integrity.sha256 !== file.sha256 ||
                        integrity.size !== file.bytes.length))
            )
                throw new Error('organization_export_backup_changed');
            const projection = await this.projectOrganizationBackupArchive({
                id,
                bytes: file.bytes,
                signal: input.signal,
                consume: async (line) => {
                    await input.checkAuthority();
                    await input.consume('backup-public-content', [line]);
                }
            });
            const capturedDevice = record.device as
                | Record<string, unknown>
                | undefined;
            const capturedExternalId =
                capturedDevice?.external_id ?? record.shellyID;
            if (
                (typeof capturedExternalId === 'string' &&
                    capturedExternalId !==
                        projection.identity.sourceDeviceId) ||
                (typeof record.model === 'string' &&
                    record.model !== projection.identity.model) ||
                (typeof record.app === 'string' &&
                    record.app !== projection.identity.app)
            )
                throw new Error('organization_export_backup_identity_mismatch');
            contentCount += projection.count;
            const declared = record.contents as
                | Record<string, unknown>
                | undefined;
            for (const key of [
                'scripts',
                'schedules',
                'webhooks',
                'dynamic_components',
                'persistent_counters'
            ])
                if (
                    declared?.[key] === true &&
                    !projection.sections.includes(key)
                )
                    throw new Error(
                        'organization_export_backup_content_missing'
                    );
            const projected = Object.fromEntries(
                [
                    'id',
                    'organizationId',
                    'device',
                    'name',
                    'deviceName',
                    'model',
                    'app',
                    'fwVersion',
                    'createdAt',
                    'createdDateKey',
                    'fileSize',
                    'contents',
                    'contentsSummary',
                    'groupIds',
                    'groupNames',
                    'source',
                    'importedBy',
                    'importedAt',
                    'metadata'
                ]
                    .filter((key) => Object.hasOwn(record, key))
                    .map((key) => [key, record[key]])
            );
            const metadataLine = sanitizeOrganizationExportLine(
                'backup-metadata',
                JSON.stringify({...projected, archiveSha256: file.sha256})
            );
            scopedRegistryHash.update(metadataLine).update('\n');
            await input.consume('backup-metadata', [metadataLine]);
            count++;
        }
        await input.checkAuthority();
        return {
            startedAt,
            completedAt: new Date().toISOString(),
            count,
            contentCount,
            metadataSha256: scopedRegistryHash.digest('hex'),
            atomic: false
        };
    }
}
