// Audit export ownership + tickets live in Postgres (migration 6107), so a
// download works after a restart and on a peer pod. Schema:
//   logging.audit_exports         (filename PK, owner_id, created_at)
//   logging.audit_export_tickets  (ticket PK, filename FK, user_id, expires_at)
import crypto from 'node:crypto';

import {tuning} from '@platform/config/tuning';
import {queryRows} from '@platform/database/PostgresProvider';

export async function bindAuditExportOwner(
    filename: string,
    userId: string
): Promise<void> {
    // ON CONFLICT DO NOTHING is the right policy: filenames carry an
    // 8-char nonce so a duplicate row means a re-export of the SAME file
    // (programmer error / retry) — keep the original owner, don't let a
    // second caller silently steal it.
    await queryRows(
        `INSERT INTO logging.audit_exports (filename, owner_id) VALUES ($1, $2)
         ON CONFLICT (filename) DO NOTHING`,
        [filename, userId]
    );
}

export async function getAuditExportOwner(
    filename: string
): Promise<string | undefined> {
    const rows = await queryRows<{owner_id: string}>(
        'SELECT owner_id FROM logging.audit_exports WHERE filename = $1',
        [filename]
    );
    return rows[0]?.owner_id;
}

export async function createAuditDownloadUrl(
    filename: string,
    userId: string
): Promise<string> {
    const ticket = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + tuning.audit.exportTtlMs);
    await queryRows(
        `INSERT INTO logging.audit_export_tickets
             (ticket, filename, user_id, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [ticket, filename, userId, expiresAt.toISOString()]
    );
    return `/api/audit-log/download/${filename}?ticket=${encodeURIComponent(ticket)}`;
}

export async function hasValidAuditDownloadTicket(
    filename: string,
    ticket: string | undefined,
    userId: string | undefined
): Promise<boolean> {
    if (!ticket || !userId) return false;
    const rows = await queryRows<{found: boolean}>(
        `SELECT TRUE AS found
           FROM logging.audit_export_tickets
          WHERE ticket = $1::uuid
            AND filename = $2
            AND user_id = $3
            AND expires_at > now()
          LIMIT 1`,
        [ticket, filename, userId]
    );
    return rows[0]?.found === true;
}

export function getAuditDownloadPath(filename: string): string {
    return `/api/audit-log/download/${filename}`;
}

export function getAuditDownloadTicketPath(filename: string): string {
    return `/api/audit-log/download-ticket/${filename}`;
}
