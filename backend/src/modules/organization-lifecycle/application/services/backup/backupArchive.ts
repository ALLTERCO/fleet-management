// Trust boundary: an uploaded archive must be a real capped ZIP naming a known Shelly model.

import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import RpcError from '@platform/rpc/types/RpcError';
import {getLogger} from '@platform/shared/services/logging/logger';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';
import AdmZip from 'adm-zip';

import {
    BACKUP_IMPORT_REJECT,
    detectContents,
    findDeviceHandle,
    findIdentity,
    inflateMember,
    openArchive,
    reject,
    yieldToLoop
} from '../../utils/organizationLifecycleBackupArchive.util';

import type {ParsedBackupArchive} from '../../types/organizationLifecycleBackup.types';
import type {DeviceIdentity} from '../../types/organizationLifecycleBackupArchive.types';

/** What BackupArchive offers its takers. */
interface BackupArchiveContract
    extends Pick<BackupArchive, 'parseAndValidateBackupArchive'> {}

@Injectable()
export class BackupArchive implements BackupArchiveContract {
    constructor(private readonly devicesHelpers: DevicesReadsFacade) {}

    private readonly logger = getLogger('BackupArchive');

    // Archives parsed at once per process; excess callers get a retryable refusal.
    private activeParses = 0;

    // Inflate JSON members one by one; stop as soon as `visit` returns true (identity found).
    private async readJsonMembers(
        entries: AdmZip.IZipEntry[],
        visit: (parsed: unknown) => boolean
    ): Promise<void> {
        const memberCap = tuning.backup.importMaxMemberBytes;
        const totalCap = tuning.backup.importMaxUncompressedBytes;
        let realTotal = 0;
        for (const entry of entries) {
            if (entry.isDirectory) continue;
            if (!entry.entryName.toLowerCase().endsWith('.json')) continue;
            if (entry.header.size > memberCap) {
                this.logger.warn(
                    'Skipped oversized backup member %s (%d bytes, cap %d)',
                    entry.entryName,
                    entry.header.size,
                    memberCap
                );
                continue;
            }
            let data: Buffer;
            try {
                data = await inflateMember(entry);
            } catch (error) {
                // A damaged or lying member is not fatal; a valid identity elsewhere gates the import.
                this.logger.debug(
                    'Backup member %s unreadable: %s',
                    entry.entryName,
                    errorMessageOf(error) ?? 'unreadable'
                );
                continue;
            }
            realTotal += data.length;
            if (data.length > memberCap || realTotal > totalCap) {
                reject(
                    BACKUP_IMPORT_REJECT.tooLarge,
                    'Backup archive uncompressed size exceeds the cap',
                    {maxUncompressedBytes: totalCap}
                );
            }
            try {
                if (visit(JSON.parse(data.toString('utf8')))) return;
            } catch {
                // A non-JSON .json member is not itself fatal.
            }
            await yieldToLoop();
        }
    }

    // Rejects non-genuine archives with ValidationFailed and a stable data.details.reason.
    async parseAndValidateBackupArchive(
        buffer: Buffer,
        maxBytes: number
    ): Promise<ParsedBackupArchive> {
        if (buffer.length > maxBytes) {
            reject(
                BACKUP_IMPORT_REJECT.tooLarge,
                'Backup file exceeds the size cap',
                {
                    sizeBytes: buffer.length,
                    maxBytes
                }
            );
        }
        if (this.activeParses >= tuning.backup.importParseConcurrency) {
            throw RpcError.Domain('RateLimitExceeded', {
                details: {
                    resourceType: 'backup_import_parse',
                    reason: 'parse_busy'
                }
            });
        }
        this.activeParses++;
        try {
            return await this.parseArchive(buffer);
        } finally {
            this.activeParses--;
        }
    }

    private async parseArchive(buffer: Buffer): Promise<ParsedBackupArchive> {
        const zip = openArchive(buffer);
        const entries = zip.getEntries();
        BackupArchive.assertArchiveBounds(entries);

        let identity: DeviceIdentity | null = null;
        let handle: {id: string; name: string} | null = null;
        await this.readJsonMembers(entries, (member) => {
            identity = identity ?? findIdentity(member, 0);
            handle = handle ?? findDeviceHandle(member, 0);
            return identity !== null && handle !== null;
        });
        const found = identity as DeviceIdentity | null;
        const device = handle as {id: string; name: string} | null;

        // A genuine backup names its device (info section) and carries its identity.
        const sourceDeviceId = found?.id || device?.id || '';
        if (!found || !sourceDeviceId) {
            reject(
                BACKUP_IMPORT_REJECT.notShellyBackup,
                'File is not a recognizable Shelly device backup'
            );
        }

        // Reject a foreign/forged archive whose model isn't a supported Shelly family.
        if (!this.devicesHelpers.isKnownShellyModel(found.model)) {
            reject(
                BACKUP_IMPORT_REJECT.unknownModel,
                `Unknown or unsupported device model: ${found.model}`,
                {model: found.model, app: found.app}
            );
        }

        return {
            model: found.model,
            app: found.app,
            fwVersion: found.ver,
            sourceDeviceId,
            deviceName: device?.name || sourceDeviceId,
            contents: detectContents(entries)
        };
    }

    private static assertArchiveBounds(entries: AdmZip.IZipEntry[]): void {
        if (entries.length === 0) {
            reject(
                BACKUP_IMPORT_REJECT.notShellyBackup,
                'Backup archive is empty'
            );
        }
        const maxEntries = tuning.backup.importMaxMembers;
        if (entries.length > maxEntries) {
            reject(
                BACKUP_IMPORT_REJECT.tooLarge,
                'Backup archive has too many entries',
                {entries: entries.length, maxEntries}
            );
        }
        // Declared sizes are an early refusal; bytes are recounted while inflating, as a header can lie.
        const maxTotal = tuning.backup.importMaxUncompressedBytes;
        let declared = 0;
        for (const entry of entries) {
            declared += entry.header.size;
            if (declared > maxTotal) {
                reject(
                    BACKUP_IMPORT_REJECT.tooLarge,
                    'Backup archive uncompressed size exceeds the cap',
                    {maxUncompressedBytes: maxTotal}
                );
            }
        }
    }
}
