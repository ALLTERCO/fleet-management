// A failed index build leaves an INVALID index behind, and a rerun of
// CREATE INDEX ... IF NOT EXISTS skips it, so it stays broken for good.
// Dropping it before migrating lets the migration build it again.

import {type Client, escapeIdentifier} from 'pg';

export interface InvalidIndex {
    schema: string;
    name: string;
    definition: string;
}

// Skips tables with a build in progress: a running concurrent build is also
// INVALID until it finishes.
const FIND_INVALID_INDEXES = `
SELECT n.nspname AS schema, c.relname AS name,
       pg_get_indexdef(i.indexrelid) AS definition
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE NOT i.indisvalid
   AND n.nspname = ANY($1::text[])
   AND NOT EXISTS (
       SELECT 1 FROM pg_stat_progress_create_index p
        WHERE p.relid = i.indrelid
          AND p.datid = (SELECT oid FROM pg_database WHERE datname = current_database()))
 ORDER BY n.nspname, c.relname`;

export async function findInvalidIndexes(
    client: Client,
    schemas: readonly string[]
): Promise<InvalidIndex[]> {
    const {rows} = await client.query<InvalidIndex>(FIND_INVALID_INDEXES, [
        [...schemas]
    ]);
    return rows;
}

// Plain DROP INDEX, not CONCURRENTLY: TimescaleDB refuses a concurrent drop
// on a hypertable. The caller's lock_timeout bounds the wait.
export async function dropIndex(
    client: Client,
    index: InvalidIndex
): Promise<void> {
    await client.query(
        `DROP INDEX IF EXISTS ${escapeIdentifier(index.schema)}.${escapeIdentifier(index.name)}`
    );
}

// Indexes that were dropped and are still missing or INVALID after migrating.
export async function findUnrebuiltIndexes(
    client: Client,
    dropped: readonly InvalidIndex[]
): Promise<InvalidIndex[]> {
    const missing: InvalidIndex[] = [];
    for (const index of dropped) {
        const {rows} = await client.query<{valid: boolean}>(
            `SELECT i.indisvalid AS valid
               FROM pg_index i
               JOIN pg_class c ON c.oid = i.indexrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = $1 AND c.relname = $2`,
            [index.schema, index.name]
        );
        if (!rows[0]?.valid) missing.push(index);
    }
    return missing;
}
