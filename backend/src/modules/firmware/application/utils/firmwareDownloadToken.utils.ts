import type {FirmwareDownloadRecord} from '../types/firmware.types';

const TOKEN_KEY_PREFIX = 'firmware-download-token:';

export function downloadTokenKey(token: string): string {
    return `${TOKEN_KEY_PREFIX}${token}`;
}

export function isDownloadRecord(
    value: unknown
): value is FirmwareDownloadRecord {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const record = value as Record<string, unknown>;
    return (
        typeof record.filePath === 'string' &&
        typeof record.fileName === 'string' &&
        typeof record.expiresAt === 'number'
    );
}
