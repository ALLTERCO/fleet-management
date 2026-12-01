import {
    QueryTxClient,
    withQueryTransaction
} from '@platform/database/PostgresProvider';
import {jsonbParam} from '@platform/database/utils/databasePostgresJsonb.util';

import {scrubSensitiveValues} from '../utils/auditBatchRow.util';

interface AuditKey {
    id: number;
    ts: string;
}

interface HistoricalRow extends AuditKey {
    method: string | null;
    params: unknown;
}

// Await after journal restoration and before traffic; a failed batch retries at next boot.
export async function scrubHistoricalAuditSecrets(): Promise<void> {
    try {
        await scrubHistory();
    } catch (error) {
        // PostgreSQL error detail can include the original secret-bearing row.
        throw Object.assign(
            new Error('Historical audit secret cleanup failed'),
            {
                code:
                    typeof error === 'object' &&
                    error !== null &&
                    'code' in error &&
                    typeof error.code === 'string' &&
                    /^[0-9A-Z]{5}$/.test(error.code)
                        ? error.code
                        : 'FM_AUDIT_SECRET_CLEANUP_FAILED'
            }
        );
    }
}

async function scrubHistory(): Promise<void> {
    const highWater = await readHighWater();
    if (!highWater) return;
    let cursor: AuditKey | null = null;
    for (;;) {
        const lastKey = await scrubPage(cursor, highWater);
        if (lastKey === null) return;
        cursor = lastKey;
    }
}

function readHighWater(): Promise<AuditKey | undefined> {
    return withQueryTransaction(async (client) => {
        await client.query("SET LOCAL transaction_timeout = '30s'");
        await client.query("SET LOCAL statement_timeout = '30s'");
        const rows = await client.query<AuditKey>(
            `SELECT source.id, source.ts::text
               FROM logging.audit_log AS source
              ORDER BY source.id DESC, source.ts DESC LIMIT 1`
        );
        return rows[0];
    });
}

function scrubPage(
    cursor: AuditKey | null,
    highWater: AuditKey
): Promise<AuditKey | null> {
    return withQueryTransaction(async (client) => {
        await client.query("SET LOCAL transaction_timeout = '30s'");
        await client.query("SET LOCAL statement_timeout = '30s'");
        const rows = await client.query<HistoricalRow>(
            `SELECT source.id, source.ts::text, source.method, source.params
                   FROM logging.audit_log AS source
                  WHERE ($1::int IS NULL OR (source.id, source.ts) > ($1::int, $2::timestamptz))
                    AND (source.id, source.ts) <= ($3::int, $4::timestamptz)
                  ORDER BY source.id, source.ts LIMIT 100`,
            [cursor?.id ?? null, cursor?.ts ?? null, highWater.id, highWater.ts]
        );
        for (const row of rows) await scrubRow(client, row);
        return rows.at(-1) ?? null;
    });
}

async function scrubRow(
    client: QueryTxClient,
    row: HistoricalRow
): Promise<void> {
    const scrubbed = scrubSensitiveValues(row.params, row.method ?? undefined);
    if (JSON.stringify(scrubbed) === JSON.stringify(row.params)) return;
    const updated = await client.query<AuditKey>(
        `UPDATE logging.audit_log
                        SET params = $3::jsonb
                      WHERE id = $1::int AND ts = $2::timestamptz
                        AND params IS NOT DISTINCT FROM $4::jsonb
                        AND method IS NOT DISTINCT FROM $5::varchar
                     RETURNING id, ts::text`,
        [
            row.id,
            row.ts,
            jsonbParam(scrubbed),
            jsonbParam(row.params),
            row.method
        ]
    );
    if (updated.length !== 1) {
        throw new Error('Historical audit row changed during secret cleanup');
    }
}
