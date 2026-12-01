import RpcError from '@platform/rpc/types/RpcError';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';
import AdmZip from 'adm-zip';

import type {DeviceIdentity} from '../types/organizationLifecycleBackupArchive.types';

// Opt-in archive sections (base config is always present); BackupComponent imports this list.
export const BACKUP_CONTENT_KEYS = [
    'ble_bondings',
    'dynamic_components',
    'persistent_counters',
    'schedules',
    'scripts',
    'webhooks',
    'matter_storage'
] as const;

// Stable reject reasons in data.details.reason; clients and tests match on them.
export const BACKUP_IMPORT_REJECT = {
    notShellyBackup: 'not_a_shelly_backup',
    unknownModel: 'unknown_device_model',
    tooLarge: 'backup_too_large'
} as const;

// Bound the recursive search for the device-info object.
const MAX_IDENTITY_SEARCH_DEPTH = 6;

export function reject(
    reason: (typeof BACKUP_IMPORT_REJECT)[keyof typeof BACKUP_IMPORT_REJECT],
    message: string,
    extra: Record<string, unknown> = {}
): never {
    throw RpcError.Domain('ValidationFailed', {
        message,
        field: 'file',
        details: {reason, ...extra}
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Shelly.GetDeviceInfo-shaped identity (string model and app), the one the restore preflight trusts.
function readIdentity(value: unknown): DeviceIdentity | null {
    if (!isRecord(value)) return null;
    const {model, app, ver, version, id} = value;
    if (typeof model !== 'string' || model.trim().length === 0) return null;
    if (typeof app !== 'string' || app.trim().length === 0) return null;
    const fw = typeof ver === 'string' ? ver : version;
    return {
        model: model.trim(),
        app: app.trim(),
        ver: typeof fw === 'string' ? fw : '',
        id: typeof id === 'string' ? id.trim() : ''
    };
}

// Depth-bounded search for the device-info object anywhere in a parsed member.
export function findIdentity(
    value: unknown,
    depth: number
): DeviceIdentity | null {
    if (depth > MAX_IDENTITY_SEARCH_DEPTH) return null;
    const direct = readIdentity(value);
    if (direct) return direct;
    if (isRecord(value)) {
        for (const child of Object.values(value)) {
            const found = findIdentity(child, depth + 1);
            if (found) return found;
        }
    }
    return null;
}

// Device id/mac and name from sys.device config, wherever nested, so the record gets a source shellyID.
export function findDeviceHandle(
    value: unknown,
    depth: number
): {id: string; name: string} | null {
    if (depth > MAX_IDENTITY_SEARCH_DEPTH || !isRecord(value)) return null;
    const device = isRecord(value.device) ? value.device : undefined;
    if (device) {
        const id =
            (typeof value.id === 'string' && value.id) ||
            (typeof device.mac === 'string' && device.mac) ||
            '';
        const name = typeof device.name === 'string' ? device.name : '';
        if (id) return {id, name};
    }
    for (const child of Object.values(value)) {
        const found = findDeviceHandle(child, depth + 1);
        if (found) return found;
    }
    return null;
}

export function openArchive(buffer: Buffer): AdmZip {
    try {
        const zip = new AdmZip(buffer);
        // Force header parse — AdmZip is lazy and won't validate until read.
        zip.getEntries();
        return zip;
    } catch (error) {
        reject(
            BACKUP_IMPORT_REJECT.notShellyBackup,
            'Uploaded file is not a valid ZIP archive',
            {cause: errorMessageOf(error) ?? 'unreadable'}
        );
    }
}

export function inflateMember(entry: AdmZip.IZipEntry): Promise<Buffer> {
    return new Promise((resolve, fail) => {
        entry.getDataAsync((data, err) => {
            if (err) fail(err);
            else resolve(data);
        });
    });
}

export const yieldToLoop = () => new Promise<void>((r) => setImmediate(r));

export function detectContents(
    entries: AdmZip.IZipEntry[]
): Record<string, boolean> {
    const names = entries.map((e) => e.entryName.toLowerCase());
    return Object.fromEntries(
        BACKUP_CONTENT_KEYS.map((key) => [
            key,
            names.some((name) => name.includes(key))
        ])
    );
}
