// Pure helpers of the audit CSV export: page windows and row formatting.
import {csvRow} from '@contracts/csv';

import type {AuditLogRow} from '../../public/types/audit.types';

// Page windows for a capped CSV export: successive (offset, limit) pairs whose
// total never exceeds maxRows, so the export can't fetch the whole audit table.
// The caller stops early once the source runs dry — this only bounds the
// ceiling. The final window is clamped so the row total lands exactly on
// maxRows rather than overshooting by up to a full batch.
export function planExportPages(
    maxRows: number,
    batchSize: number
): Array<{offset: number; limit: number}> {
    const pages: Array<{offset: number; limit: number}> = [];
    for (let offset = 0; offset < maxRows; offset += batchSize) {
        pages.push({offset, limit: Math.min(batchSize, maxRows - offset)});
    }
    return pages;
}

// Pure transform: AuditLogger row list -> trailing-newline CSV chunk.
// Single-device rows use shelly_id; bulk rows fall back to shelly_ids.
export function formatAuditRowsAsCsv(rows: readonly AuditLogRow[]): string {
    return `${rows
        .map((row) =>
            csvRow([
                row.ts?.toISOString(),
                row.event_type,
                row.username,
                row.shelly_id || row.shelly_ids?.join('|'),
                row.method,
                row.success,
                row.error_message,
                row.ip_address,
                JSON.stringify(row.params || {})
            ])
        )
        .join('\n')}\n`;
}
