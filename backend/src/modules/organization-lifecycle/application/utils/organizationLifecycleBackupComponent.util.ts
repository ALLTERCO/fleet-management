import {createHash, randomBytes} from 'node:crypto';

import RpcError from '@platform/rpc/types/RpcError';

import {BACKUP_CONTENT_KEYS} from './organizationLifecycleBackupArchive.util';

import type {RpcAuditInput} from '@modules/audit/public/types/audit.types';
import type {BackupQueuedUnit} from '@modules/organization/public/types/organization.types';
import type {BackupMetadata} from '../types/organizationLifecycleBackup.types';
import type {
    BackupCurrentBinding,
    BackupStatusPayload,
    RestoreToDeviceParams
} from '../types/organizationLifecycleBackupComponent.types';

export const BACKUP_LINK_STATE = {
    notLinkedYet: 'not_linked_yet',
    unconfirmed: 'linked_unconfirmed',
    confirmed: 'confirmed'
} as const;

// Audit row for an automatic link names the importer: the link happens on whoever reads next.
export function backupLinkAuditInput(
    backup: BackupMetadata,
    importedBy: BackupMetadata['importedBy']
): RpcAuditInput {
    return {
        username: importedBy?.username ?? 'system',
        actorUserId: importedBy?.userId,
        method: 'Backup.Link',
        params: {
            id: backup.id,
            shellyID: backup.device.external_id,
            deviceId: backup.device.id,
            trigger: 'auto-link on read'
        },
        organizationId: backup.organizationId ?? undefined
    };
}

// Cap download size: GetFile base64-buffers the whole file (~2.3x RAM).
const GET_FILE_MAX_BYTES = 50 * 1024 * 1024;

// Reject a download whose file exceeds the buffer cap (OOM guard).
export function assertBackupDownloadWithinCap(sizeBytes: number): void {
    if (sizeBytes > GET_FILE_MAX_BYTES) {
        throw RpcError.Domain('ValidationFailed', {
            message: `Backup file too large for download (${Math.round(sizeBytes / 1024 / 1024)}MB, max ${Math.round(GET_FILE_MAX_BYTES / 1024 / 1024)}MB)`,
            field: 'size',
            details: {sizeBytes, maxBytes: GET_FILE_MAX_BYTES}
        });
    }
}

export function generateId(): string {
    return `${Date.now()}-${randomBytes(6).toString('hex')}`;
}

export function normalizeBackupContents(
    contents?: Record<string, unknown>
): Record<string, boolean> {
    return Object.fromEntries(
        BACKUP_CONTENT_KEYS.map((key) => [key, Boolean(contents?.[key])])
    );
}

export function summarizeBackupContents(
    contents: Record<string, boolean>
): string {
    const enabled = BACKUP_CONTENT_KEYS.filter((key) => contents[key]);
    return enabled.length > 0 ? enabled.join(', ') : 'base config only';
}

export function filterEnabledBackupContents(
    contents?: Record<string, boolean>
): Record<string, boolean> | undefined {
    if (!contents) return undefined;

    const enabledEntries = BACKUP_CONTENT_KEYS.filter(
        (key) => contents[key]
    ).map((key) => [key, true] as const);
    if (enabledEntries.length === 0) {
        return undefined;
    }

    return Object.fromEntries(enabledEntries);
}

export function uniqueShellyIds(shellyIDs: readonly string[]): string[] {
    return [...new Set(shellyIDs.map((id) => id.trim()).filter(Boolean))];
}

export function hashBackupJobRequest(
    mode: 'create' | 'restore',
    target: Record<string, unknown>
): string {
    return createHash('sha256')
        .update(JSON.stringify({mode, target}))
        .digest('hex');
}

// The live binding; null when the device was deleted, left the org, or never was in Fleet (detached import).
export function liveBackupBinding(
    backup: BackupMetadata,
    currentBinding: BackupCurrentBinding | null
): BackupCurrentBinding | null {
    if (currentBinding?.organizationId === backup.organizationId) {
        return currentBinding;
    }
    // Self-hosted: a record with no owner and no device id is judged on the device id it names.
    if (backup.organizationId === null && backup.device.id === null) {
        return {externalId: backup.device.external_id, organizationId: null};
    }
    return null;
}

export function readBackupRestoreJobTarget(
    unit: BackupQueuedUnit
): RestoreToDeviceParams {
    const target = unit.target_summary;
    const backupId = target.backupId;
    if (typeof backupId !== 'string' && typeof backupId !== 'number') {
        throw new Error('Backup restore job is missing target backupId');
    }
    const restore =
        target.restore &&
        typeof target.restore === 'object' &&
        !Array.isArray(target.restore)
            ? (target.restore as Record<string, boolean>)
            : undefined;
    return {
        id: String(backupId),
        shellyID: unit.device_id,
        restore,
        confirmLinkedDevice: target.confirmLinkedDevice === true
    };
}

export function getCreatedDateKey(timestamp: number): string {
    return new Date(timestamp).toISOString().slice(0, 10);
}

export function findBackupContentMismatches(
    requested: Record<string, boolean>,
    actual: Record<string, boolean>
): string[] {
    return BACKUP_CONTENT_KEYS.filter(
        (key) => Boolean(requested[key]) !== Boolean(actual[key])
    );
}

export function isExpectedRebootRpcError(error: unknown): boolean {
    const code = RpcError.codeOf(error);
    const message = (RpcError.messageOf(error) ?? String(error)).toLowerCase();

    return (
        code === -109 ||
        code === -32900 ||
        message.includes('shutting down') ||
        message.includes('device not found') ||
        message.includes('timeout') ||
        message.includes('closed')
    );
}

export function isExpectedFinalRestoreRpcError(error: unknown): boolean {
    const message = (RpcError.messageOf(error) ?? String(error)).toLowerCase();
    return (
        isExpectedRebootRpcError(error) ||
        message.includes('chunk send timeout')
    );
}

export function extractBackupStatus(
    payload: unknown
): Record<string, unknown> | undefined {
    const status = payload as BackupStatusPayload | null | undefined;
    return status?.sys?.backup ?? status?.backup;
}

export function getBackupCreated(payload: unknown): number | undefined {
    const created = extractBackupStatus(payload)?.created;
    return typeof created === 'number' ? created : undefined;
}

const SAFE_ID_PATTERN = /^[\w.-]+$/;

export function validateBackupId(id: string) {
    if (!id || !SAFE_ID_PATTERN.test(id)) {
        throw RpcError.InvalidParams(`Invalid backup ID: ${id}`);
    }
}

export function storedBackupName(value: unknown): string | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const name = (value as {name?: unknown}).name;
    return typeof name === 'string' ? name : undefined;
}
