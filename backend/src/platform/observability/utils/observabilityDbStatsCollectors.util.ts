// DB telemetry collectors: database size, fleet composition, largest tables,
// and top query timings, published to /metrics. Each collector is best-effort
// and isolated so one failing query never blocks the others. The query function
// is injected to keep this free of a cycle with PostgresProvider.

import * as Observability from '../Observability';

export type DbQuery = <T = unknown>(
    sql: string,
    params?: readonly unknown[]
) => Promise<T[]>;

// Tag a query by its schema.function (or schema.table) so labels stay bounded;
// the raw normalised query text would be unbounded cardinality. Exported for unit test.
export function queryTag(query: string): string | null {
    const fn = query.match(/"?([a-z_][a-z0-9_]*)"?\."?(fn_[a-z0-9_]+)"?\s*\(/i);
    if (fn) return `${fn[1]}.${fn[2]}`;
    const rel = query.match(
        /\b(?:from|into|update)\s+"?([a-z_][a-z0-9_]*)"?\."?([a-z_][a-z0-9_]*)"?/i
    );
    if (rel) return `${rel[1]}.${rel[2]}`;
    return null;
}

export async function collectDbSize(query: DbQuery): Promise<void> {
    const rows = await query<{bytes: string}>(
        'SELECT pg_database_size(current_database())::text AS bytes'
    );
    Observability.setGauge('db_size_bytes', Number(rows[0]?.bytes ?? 0));
}

// Devices by kind, generation and top models, so load/cost metrics correlate
// with the connected fleet.
export async function collectFleetComposition(
    query: DbQuery,
    topModels: number
): Promise<void> {
    const rows = await query<{
        kind: string;
        generation: string;
        model: string;
        n: string;
    }>(
        `SELECT COALESCE(kind, 'unknown') AS kind,
                COALESCE(jdoc->'info'->>'gen', jdoc->'status'->'sys'->>'gen', 'unknown') AS generation,
                COALESCE(jdoc->'info'->>'model', jdoc->'status'->'sys'->>'model', 'unknown') AS model,
                count(*)::text AS n
         FROM device.list
         GROUP BY 1, 2, 3`
    );
    const byKindGen = new Map<
        string,
        {kind: string; generation: string; n: number}
    >();
    const byModel = new Map<string, number>();
    let total = 0;
    for (const r of rows) {
        const n = Number(r.n) || 0;
        total += n;
        const key = `${r.kind}\u0000${r.generation}`;
        const kg = byKindGen.get(key);
        if (kg) kg.n += n;
        else byKindGen.set(key, {kind: r.kind, generation: r.generation, n});
        byModel.set(r.model, (byModel.get(r.model) ?? 0) + n);
    }
    const top = [...byModel].sort((a, b) => b[1] - a[1]).slice(0, topModels);
    Observability.replaceLabeledGauges(
        'devices',
        [...byKindGen.values()].map(({kind, generation, n}) => ({
            labels: {kind, generation},
            value: n
        }))
    );
    Observability.replaceLabeledGauges(
        'devices_by_model',
        top.map(([model, value]) => ({labels: {model}, value}))
    );
    Observability.setGauge('devices_total', total);
}

// Largest tables, hypertable-aware (chunk totals via hypertable_size), so it is
// clear what is filling the database.
export async function collectTableSizes(
    query: DbQuery,
    topN: number
): Promise<void> {
    const rows = await query<{tbl: string; bytes: string}>(
        `WITH ht AS (
            SELECT hypertable_schema || '.' || hypertable_name AS label,
                   format('%I.%I', hypertable_schema, hypertable_name) AS name
            FROM timescaledb_information.hypertables
         ),
         sized AS (
            SELECT label AS tbl, hypertable_size(name::regclass) AS bytes FROM ht
            UNION ALL
            SELECT t.schemaname || '.' || t.relname AS tbl,
                   pg_total_relation_size(t.relid) AS bytes
            FROM pg_catalog.pg_statio_user_tables t
            WHERE t.schemaname !~ '^_timescaledb'
              AND NOT EXISTS (
                SELECT 1 FROM ht WHERE ht.label = t.schemaname || '.' || t.relname
            )
         )
         SELECT tbl, bytes::text AS bytes
         FROM sized ORDER BY bytes DESC NULLS LAST LIMIT $1`,
        [topN]
    );
    Observability.replaceLabeledGauges(
        'db_table_size_bytes',
        rows.map((r) => ({labels: {table: r.tbl}, value: Number(r.bytes) || 0}))
    );
}

// Top queries by cumulative time, aggregated by tag. Reads pg_stat_statements.
export async function collectDbQueryStats(
    query: DbQuery,
    topN: number
): Promise<void> {
    const rows = await query<{
        queryid: string;
        calls: number;
        total_exec_time: number;
        query: string;
    }>(
        `SELECT queryid::text AS queryid, calls, total_exec_time, query
         FROM pg_stat_statements
         WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
         ORDER BY total_exec_time DESC
         LIMIT $1`,
        [topN]
    );
    const byTag = new Map<string, {total: number; calls: number}>();
    for (const r of rows) {
        const tag = queryTag(r.query) ?? `q${r.queryid}`;
        const a = byTag.get(tag) ?? {total: 0, calls: 0};
        a.total += Number(r.total_exec_time) || 0;
        a.calls += Number(r.calls) || 0;
        byTag.set(tag, a);
    }
    const samples = [...byTag].map(([query, value]) => ({
        labels: {query},
        ...value
    }));
    Observability.replaceLabeledGauges(
        'db_query_total_time_ms',
        samples.map(({labels, total}) => ({labels, value: Math.round(total)}))
    );
    Observability.replaceLabeledGauges(
        'db_query_calls',
        samples.map(({labels, calls}) => ({labels, value: calls}))
    );
    Observability.replaceLabeledGauges(
        'db_query_mean_time_ms',
        samples.map(({labels, total, calls}) => ({
            labels,
            value: calls ? Math.round((total / calls) * 100) / 100 : 0
        }))
    );
}

// WAL activity (cumulative). rate() gives DB write pressure — the direct signal
// of write load, e.g. the drop after the lock-free fn_add change.
export async function collectWalStats(query: DbQuery): Promise<void> {
    const rows = await query<{
        wal_records: string;
        wal_fpi: string;
        wal_bytes: string;
    }>(
        'SELECT wal_records::text, wal_fpi::text, wal_bytes::text FROM pg_stat_wal'
    );
    const r = rows[0];
    if (!r) return;
    Observability.setGauge('wal_records_total', Number(r.wal_records) || 0);
    Observability.setGauge('wal_fpi_total', Number(r.wal_fpi) || 0);
    Observability.setGauge('wal_bytes_total', Number(r.wal_bytes) || 0);
}

// Live/dead tuples and autovacuum activity for the tables with the most dead
// tuples — the bloat signal (e.g. device.list under heavy updates).
export async function collectTableChurn(
    query: DbQuery,
    topN: number
): Promise<void> {
    const rows = await query<{
        tbl: string;
        live: string;
        dead: string;
        av: string;
    }>(
        `SELECT schemaname || '.' || relname AS tbl,
                n_live_tup::text AS live,
                n_dead_tup::text AS dead,
                autovacuum_count::text AS av
         FROM pg_stat_user_tables
         WHERE schemaname !~ '^_timescaledb'
         ORDER BY n_dead_tup DESC LIMIT $1`,
        [topN]
    );
    const samples = rows.map((r) => ({
        labels: {table: r.tbl},
        live: Number(r.live) || 0,
        dead: Number(r.dead) || 0,
        av: Number(r.av) || 0
    }));
    Observability.replaceLabeledGauges(
        'db_table_live_tuples',
        samples.map(({labels, live}) => ({labels, value: live}))
    );
    Observability.replaceLabeledGauges(
        'db_table_dead_tuples',
        samples.map(({labels, dead}) => ({labels, value: dead}))
    );
    Observability.replaceLabeledGauges(
        'db_table_autovacuum_count',
        samples.map(({labels, av}) => ({labels, value: av}))
    );
}

// Seconds until the soonest-expiring active device certificate and enrollment
// token — lifecycle early-warnings. Each absent when none are active.
export async function collectCredentialExpiry(query: DbQuery): Promise<void> {
    const rows = await query<{cert: string | null; token: string | null}>(
        `SELECT
            (SELECT EXTRACT(EPOCH FROM (min(not_after) - now()))
             FROM organization.certificates
             WHERE not_after > now())::text AS cert,
            (SELECT EXTRACT(EPOCH FROM (min(not_after) - now()))
             FROM organization.device_ingress_enrollment_token
             WHERE not_after > now())::text AS token`
    );
    const r = rows[0];
    const cert = r?.cert == null ? null : Number(r.cert) || 0;
    const token = r?.token == null ? null : Number(r.token) || 0;
    if (cert !== null) {
        Observability.setGauge('cert_seconds_to_expiry', cert);
    } else {
        Observability.removeGauge('cert_seconds_to_expiry');
    }
    if (token !== null) {
        Observability.setGauge('token_seconds_to_expiry', token);
    } else {
        Observability.removeGauge('token_seconds_to_expiry');
    }
}

// Count of applied migrations — a schema-version signal; a jump means a
// migration ran, a mismatch across instances means schema drift.
export async function collectSchemaVersion(query: DbQuery): Promise<void> {
    const rows = await query<{n: string}>(
        'SELECT count(*)::text AS n FROM migration."migration.list"'
    );
    Observability.setGauge(
        'schema_migrations_applied',
        Number(rows[0]?.n ?? 0)
    );
}
