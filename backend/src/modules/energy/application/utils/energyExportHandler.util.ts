import {basename} from 'node:path';

export const EXPORT_OWNERSHIP_TTL_SEC = 24 * 60 * 60;

// Single source of truth for the owner-bound download URL of a report file.
const DOWNLOAD_BASE = '/api/exports/download';

export function downloadUrlFor(fileOrPath: string): string {
    return `${DOWNLOAD_BASE}/${basename(fileOrPath)}`;
}

export function parseExportPrincipal(
    value: string
): {userId: string; organizationId: string} | null {
    if (!value.startsWith('{')) return null;
    try {
        const parsed = JSON.parse(value) as Record<string, unknown>;
        return typeof parsed.userId === 'string' &&
            typeof parsed.organizationId === 'string'
            ? {userId: parsed.userId, organizationId: parsed.organizationId}
            : null;
    } catch {
        return null;
    }
}
