import {Client, Pool, type PoolClient, type PoolConfig} from 'pg';

import {envInt} from '../config/envReader';
import {LINKED_SCHEMAS} from '../config/migrationLayout';
import {tuning} from '../config/tuning';
import * as Observability from '../observability/Observability';
import {
    startHoldPeaks,
    watchDbGate,
    watchPoolConnections
} from '../observability/services/dbPoolMetrics';
import {
    buildDbRuntimeErrorSnapshot,
    buildDbRuntimeSnapshot,
    getDbRuntimeSnapshot,
    readExpectedTimescaleImage,
    setDbRuntimeSnapshot
} from '../observability/services/dbRuntime';
import {startDbStats, stopDbStats} from '../observability/services/dbStats';
import {formatError} from '../shared/utils/formatError';
import {runMigrationAttempt, runWithLockRetries} from './migrationAttempt';
import {
    type DbCallTiming,
    type DbQueryTarget,
    dbCallSiteLabel,
    markDbCall,
    runWithDbCallTiming,
    sendDbQuery
} from './services/databaseDbCallTiming.service';
import {
    dropIndex,
    findInvalidIndexes,
    findUnrebuiltIndexes,
    type InvalidIndex
} from './services/databaseMigrationInvalidIndexes.service';
import {ArrayParamClient} from './services/databasePgArrayParam.service';
import {
    DbCheckoutGateFactory,
    type PoolStatsLike,
    PriorityPool,
    priorityPoolStats
} from './services/databasePostgresPriorityPool.service';
import {
    type DbMethodCaller,
    PostgresRuntime
} from './services/databasePostgresRuntime.service';
import {
    assertNoOpenTransaction,
    runInTransactionScope
} from './services/databasePostgresTransactionScope.service';
import {DatabaseToolsSlot} from './services/ports/databaseTools.slot';
import {
    readyPostgresRuntime,
    setPostgresRuntime
} from './services/ports/postgresRuntime.slot';
import {
    type PostgresStoredProcedureBridge,
    StoredProcedureBridgeError
} from './types/databaseStoredProcedureBridge.types';
import {
    MIGRATION_ADVISORY_LOCK_KEY,
    MIGRATION_PATH_MARKER,
    migrationLedgerTable,
    normalizeMigrationLedgerName
} from './utils/databaseMigrationLedger.util';

import type {config_rc_t} from '../config';

function runtime() {
    return readyPostgresRuntime();
}

function databaseTools() {
    return DatabaseToolsSlot.ready();
}

export type get_resp_t = {
    external_id: string;
    created: Date;
    updated: Date;
    jdoc: any;
    control_access: number;
    id: number;
};

// One row of the retired ("trash") device list.
export type RetiredDeviceRow = {
    id: number;
    external_id: string;
    organization_id: string;
    kind: string | null;
    deleted_at: Date;
};

export const ACCESS_CONTROL = {
    PENDING: 1,
    DENIED: 2,
    ALLOWED: 3
} as const;

// node-pg serializes a top-level JS array as a Postgres array literal,
// not JSON, so a jsonb param rejects it. Bind as JSON text instead.
export function asJsonbParam(value: unknown): string {
    return JSON.stringify(value);
}

export interface PoolPressure {
    waitingCount: number;
    usage: number;
}

export interface PoolObservabilityStats
    extends Record<string, number | string> {
    totalCount: number;
    idleCount: number;
    waitingCount: number;
    status: 'healthy' | 'warning' | 'critical';
}

export function poolObservabilityStats(
    pool: PoolStatsLike
): PoolObservabilityStats {
    const totalCount = pool.totalCount ?? 0;
    const idleCount = pool.idleCount ?? 0;
    const waitingCount = pool.waitingCount ?? 0;
    const usage = totalCount > 0 ? (totalCount - idleCount) / totalCount : 0;
    return {
        totalCount,
        idleCount,
        waitingCount,
        status: usage > 0.9 ? 'critical' : usage > 0.7 ? 'warning' : 'healthy'
    };
}

// Both handlers are needed: a dropped idle or checked-out connection emits
// 'error' and, with no listener, crashes the process.
// The application name lets pg_stat_activity tell the pools apart.
export function createManagedPool(
    connectionString: string,
    max: number,
    applicationName?: string
): Pool {
    const pool = new Pool({
        connectionString,
        max,
        idleTimeoutMillis: tuning.db.idleTimeoutMs,
        maxLifetimeSeconds: tuning.db.maxLifetimeSeconds,
        ...(applicationName ? {application_name: applicationName} : {})
    });
    pool.on('error', (error) => {
        runtime().logger.warn('pool idle-client error: %s', error.message);
    });
    pool.on('connect', (client) => {
        client.on('error', (error) => {
            runtime().logger.warn(
                'pool active-client error: %s',
                error.message
            );
        });
    });
    return pool;
}

// Pure pressure readout for a pg pool: usage is the busy fraction, waitingCount
// is queued clients. An absent or empty pool reads as no pressure.
export function poolPressureFromStats(
    stats: PoolStatsLike | undefined
): PoolPressure {
    if (
        !stats ||
        typeof stats.totalCount !== 'number' ||
        stats.totalCount === 0
    ) {
        return {waitingCount: 0, usage: 0};
    }
    const total = stats.totalCount;
    const idle = typeof stats.idleCount === 'number' ? stats.idleCount : 0;
    return {
        waitingCount:
            typeof stats.waitingCount === 'number' ? stats.waitingCount : 0,
        usage: (total - idle) / total
    };
}

// Pressure of the shared pool. With `exceptWorkload`, that kind's own
// connections and waiters are left out: em-sync borrows idle connections, and
// its catch-up brake must back off for other work, never for itself.
export function getQueryPoolPressure(exceptWorkload?: string): PoolPressure {
    const pool = runtime().sharedPool;
    if (!pool) return poolPressureFromStats(undefined);
    const stats = priorityPoolStats(pool);
    if (exceptWorkload === undefined || !(pool instanceof PriorityPool)) {
        return poolPressureFromStats(stats);
    }
    const own = pool.workloadGateStats(exceptWorkload);
    const total = stats.totalCount;
    const busy = Math.max(0, total - stats.idleCount - own.inUse);
    // pg-pool's own queue, after the gate, belongs to no kind.
    const pgWaiting = pool.waitingCount ?? 0;
    return poolPressureFromStats({
        totalCount: total,
        idleCount: total - busy,
        waitingCount: pgWaiting + own.othersWaiting
    });
}

// Connections a meter write lane may use now: its guaranteed share always,
// more while other work leaves connections idle, never past the borrowing
// ceiling.
export function getEmSyncWriteConnections(
    workload: 'em-sync' | 'em-history' = 'em-sync'
): number {
    const share = tuning.db.workloadCaps[workload];
    const pool = runtime().sharedPool;
    if (!(pool instanceof PriorityPool)) return share;
    const own = pool.workloadGateStats(workload);
    return Math.min(own.ceiling, Math.max(own.share, own.inUse + own.room));
}

export async function rawCall(name: string, params: any) {
    return runtime().requireCall()(name, params);
}

// pg returns scalar SQL functions as a single-row, single-column object
// whose key matches the function name (e.g. `add_report_config: 42`).
// Renames or schema drift silently zero this out without a helper, so
// every scalar handler should funnel through this.
export function extractScalar(rows: readonly unknown[] | undefined): unknown {
    const row = rows?.[0];
    if (row === undefined || row === null) return undefined;
    if (typeof row !== 'object') return row;
    const values = Object.values(row as Record<string, unknown>);
    return values.length === 1
        ? values[0]
        : ((row as Record<string, unknown>).id ?? values[0]);
}

// Shape of a callMethod/rawCall result — one home for the repos that map it.
export interface DbResult {
    rows?: ReadonlyArray<Record<string, unknown>>;
}

// Scalar stored functions return one row, one column. These coerce that
// single value, defaulting when the result set is empty.
export function extractScalarNumber(result: unknown): number {
    const v = extractScalar((result as DbResult)?.rows);
    return typeof v === 'number' ? v : Number(v ?? 0);
}

export function extractScalarBoolean(result: unknown): boolean {
    const v = extractScalar((result as DbResult)?.rows);
    return v === true || v === 't' || v === 'true';
}

// Postgres surfaces statement_timeout cancellation as SQLSTATE 57014
// (query_canceled). Surface to ops via counter + rate-limited warn so a
// chronic timeout shows up in monitoring without log floods.
const PG_QUERY_CANCELED = '57014';
function recordPgQueryTimeout(sql: string): void {
    Observability.incrementCounter('pg_query_statement_timeout_total');
    const now = Date.now();
    const state = runtime();
    if (now - state.lastTimeoutWarnTs > 60_000) {
        state.lastTimeoutWarnTs = now;
        const preview = sql.slice(0, 120).replace(/\s+/g, ' ');
        runtime().logger.warn(
            'pg statement_timeout fired (preview=%s)',
            preview
        );
    }
}

// Both call paths check out from one pool, so a transaction open on either
// path would wait on itself for a second connection.
function assertNoOpenSharedPoolTransaction(operation: string): void {
    assertNoOpenTransaction('main', operation);
    assertNoOpenTransaction('query', operation);
}

export async function queryRows<T = any>(
    sql: string,
    params: readonly unknown[] = []
): Promise<T[]> {
    assertNoOpenSharedPoolTransaction('queryRows');
    const sharedPool = runtime().sharedPool;
    if (!sharedPool) {
        // The under-test signal that the test forgot to install a pool stub.
        // Production callers see this only when initDatabase hasn't run.
        throw new Error(
            tuning.db.underNodeTest
                ? `queryRows called with no pool. In tests, call __setQueryPoolForTests({query: ...}) before exercising this code path. Failing SQL: ${sql.slice(0, 200)}`
                : 'Database not ready'
        );
    }
    const pool = sharedPool;
    const timed = Observability.getLevel() >= 2;
    const t0 = timed ? performance.now() : 0;
    try {
        const result = await Observability.timeDbCall(
            {path: 'sql', method: () => `sql:${dbCallSiteLabel()}`},
            (timing) =>
                runWithDbCallTiming(timing, () =>
                    sendDbQuery(pool, sql, [...params], timing)
                )
        );
        if (timed)
            Observability.recordDbTiming(
                'postgres.queryRows',
                performance.now() - t0
            );
        return result.rows as T[];
    } catch (err) {
        if ((err as {code?: string})?.code === PG_QUERY_CANCELED) {
            recordPgQueryTimeout(sql);
        }
        throw err;
    }
}

export interface QueryTxClient {
    query<T = any>(sql: string, params?: readonly unknown[]): Promise<T[]>;
}

// Minimal pg client surface used by the transaction body. Pulled out as an
// interface so the body is testable without a live pool. Timed statements
// use pg's callback form.
export interface PgLikeClient extends DbQueryTarget<{rows: unknown[]}> {
    release(): void;
}

export interface PgLikePool {
    connect(): Promise<PgLikeClient>;
}

async function queryInTransaction<U>(
    client: PgLikeClient,
    sql: string,
    params?: readonly unknown[]
): Promise<U[]> {
    const result = await Observability.timeDbCall(
        {path: 'sql', method: () => `sql:${dbCallSiteLabel()}`},
        (timing) =>
            sendDbQuery(client, sql, params ? [...params] : undefined, timing)
    );
    return result.rows as U[];
}

// BEGIN/COMMIT/ROLLBACK around a callback. Exported separately so tests can
// drive it with a fake pool.
export async function runInTransaction<T>(
    pool: PgLikePool,
    fn: (client: QueryTxClient) => Promise<T>
): Promise<T> {
    assertNoOpenSharedPoolTransaction('BEGIN');
    return await Observability.timeDbCall(
        {path: 'sql', method: () => `tx:${dbCallSiteLabel()}`},
        (timing) => transactOn({pool, timing}, fn)
    );
}

interface TransactionCheckout {
    pool: PgLikePool;
    timing: DbCallTiming | undefined;
}

async function transactOn<T>(
    checkout: TransactionCheckout,
    fn: (client: QueryTxClient) => Promise<T>
): Promise<T> {
    const client = await runWithDbCallTiming(checkout.timing, () =>
        checkout.pool.connect()
    );
    markDbCall(checkout.timing, 'checkoutResumedAt');
    const tx: QueryTxClient = {
        query: <U = any>(sql: string, params?: readonly unknown[]) =>
            queryInTransaction<U>(client, sql, params)
    };
    try {
        await client.query('BEGIN');
        // 0 = no cap. FM_DB_TX_STATEMENT_TIMEOUT_MS. Direct env keeps file leaf.
        const stmtTimeoutMs = envInt(
            'FM_DB_TX_STATEMENT_TIMEOUT_MS',
            30_000,
            0
        );
        if (stmtTimeoutMs > 0) {
            await client.query(
                `SET LOCAL statement_timeout = ${stmtTimeoutMs}`
            );
        }
        const result = await runInTransactionScope('query', () => fn(tx));
        await client.query('COMMIT');
        return result;
    } catch (err) {
        try {
            await client.query('ROLLBACK');
        } catch {
            // Preserve the original error if rollback also fails.
        }
        throw err;
    } finally {
        client.release();
    }
}

// Multi-statement SQL transaction on the shared pool. Use when several
// queryRows calls must share a snapshot or hold an advisory lock.
export async function withQueryTransaction<T>(
    fn: (client: QueryTxClient) => Promise<T>
): Promise<T> {
    const sharedPool = runtime().sharedPool;
    if (!sharedPool) throw new Error('Database not ready');
    return runInTransaction(sharedPool as unknown as PgLikePool, fn);
}

/** Statement cap for background exports and report jobs; 0 = no cap. */
export function exportStatementTimeoutMs(): number {
    return envInt('FM_EXPORT_STATEMENT_TIMEOUT_MS', 900_000, 0);
}

// Raw pooled client for streaming reads (COPY TO STDOUT). Wraps the work in a
// transaction so SET LOCAL statement_timeout (FM_EXPORT_STATEMENT_TIMEOUT_MS,
// 0 = no cap) is scoped to this borrow and never leaks onto the pooled
// connection. Always releases the client, even on error.
export async function withPooledClient<T>(
    fn: (client: PoolClient) => Promise<T>
): Promise<T> {
    const sharedPool = runtime().sharedPool;
    if (!sharedPool) throw new Error('Database not ready');
    assertNoOpenSharedPoolTransaction('withPooledClient');
    const client = await sharedPool.connect();
    try {
        await client.query('BEGIN');
        const timeoutMs = exportStatementTimeoutMs();
        if (timeoutMs > 0) {
            await client.query(`SET LOCAL statement_timeout = ${timeoutMs}`);
        }
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        try {
            await client.query('ROLLBACK');
        } catch {
            // Preserve the original error if rollback also fails.
        }
        throw err;
    } finally {
        client.release();
    }
}

// Test specs install their fakes while the file loads, before the shared setup fills the slot.
function fillRuntimeForTests(): PostgresRuntime {
    try {
        return runtime();
    } catch {
        const fresh = new PostgresRuntime();
        setPostgresRuntime(fresh);
        return fresh;
    }
}

// Test-only: install a fake pool so queryRows / withQueryTransaction can be
// driven without a live database. Pass undefined to clear. Production code
// must never call this.
export function __setQueryPoolForTests(
    fake:
        | {
              query: (
                  sql: string,
                  params: unknown[]
              ) => Promise<{rows: unknown[]}>;
              // Needed only by withQueryTransaction.
              connect?: () => Promise<PgLikeClient>;
          }
        | undefined
): void {
    fillRuntimeForTests().sharedPool = fake as unknown as Pool | undefined;
}

export function __setCallDbMethodForTests(
    fake:
        | (<T = any>(name: string, params: any, txId?: number) => Promise<T>)
        | undefined
): void {
    fillRuntimeForTests().callDbMethod = fake as DbMethodCaller | undefined;
}

export async function get(
    shellyID: string | null = null,
    controlAccess: number | null = null,
    txId?: number
): Promise<get_resp_t[]> {
    const result = await runtime().requireCall()(
        'device.fn_fetch',
        {
            p_external_id: shellyID,
            p_control_access: controlAccess || null
        },
        txId
    );

    return result.rows;
}

export async function getBatch(shellyIDs: string[]): Promise<get_resp_t[]> {
    runtime().requireCall();
    if (shellyIDs.length === 0) return [];
    const result = await runtime().requireCall()('device.fn_fetch_batch', {
        p_external_ids: shellyIDs
    });
    return result.rows;
}

/**
 * Resolve a batch of shellyIDs to their internal DB row IDs.
 *
 * Phase 0b shared accessor — lets every component that needs an internal id
 * skip the duplicated `getBatch() -> row.id` filtering that FM and
 * DeviceComponent both open-code today.
 *
 * - Unknown shellyIDs are silently omitted from the returned map. Callers
 *   decide whether that is an error or simply a pruned input.
 * - `internalIds` and `idMap` are returned together so downstream code can
 *   both pass arrays into DB functions and render back to shellyIDs without
 *   a second query.
 */
export async function resolveDeviceIds(shellyIDs: string[]): Promise<{
    internalIds: number[];
    idMap: Record<number, string>;
}> {
    if (shellyIDs.length === 0) return {internalIds: [], idMap: {}};
    const {rows} = await runtime().requireCall()('device.fn_resolve_ids', {
        p_external_ids: shellyIDs
    });
    const internalIds: number[] = [];
    const idMap: Record<number, string> = {};
    for (const row of rows) {
        if (typeof row.id === 'number') {
            internalIds.push(row.id);
            idMap[row.id] = row.external_id;
        }
    }
    return {internalIds, idMap};
}

export async function getPendingDevices() {
    return get(null, ACCESS_CONTROL.PENDING);
}

export async function getDeniedDevices(
    organizationId: string
): Promise<get_resp_t[]> {
    const result = await runtime().requireCall()('device.fn_fetch_denied', {
        p_organization_id: organizationId
    });
    return result.rows;
}

export async function accessControl(
    shellyID?: string,
    id?: number,
    controlAccess?: number,
    txId?: number
): Promise<get_resp_t | undefined> {
    runtime().requireCall();
    const rows = (
        await runtime().requireCall()(
            'device.fn_fetch',
            {
                p_external_id: shellyID,
                p_id: id,
                p_control_access: controlAccess
            },
            txId
        )
    ).rows;
    if (!rows[0]) return undefined;
    return rows[0] as get_resp_t;
}

export async function allowAccessControl(id: number, txId?: number) {
    return await runtime().requireCall()<void>(
        'device.fn_control_access_allow',
        {p_id: id},
        txId
    );
}

/**
 * Batch admit / deny / quarantine for (externalId, jdoc) pairs.
 * p_control_access: 2=denied, 3=allowed (1=pending default).
 * organizationId stamps org in the same write; null for deny/quarantine.
 */
// overrideDenied: true lets the write change a row already DENIED (operator
// revive); false leaves it untouched and returns it as-is.
// createMissing: true inserts a row for an unknown id; false updates only what
// already exists, so a deny never conjures a device.
export async function admitBatch(
    admissions: Array<{externalId: string; jdoc?: unknown}>,
    controlAccess: 2 | 3,
    organizationId: string | null,
    overrideDenied: boolean,
    createMissing: boolean
): Promise<get_resp_t[]> {
    runtime().requireCall();
    if (admissions.length === 0) return [];
    const payload = admissions.map(({externalId, jdoc}) => ({
        external_id: externalId,
        jdoc: jdoc ?? null
    }));
    const result = await runtime().requireCall()('device.fn_admit_batch', {
        p_admissions: asJsonbParam(payload),
        p_control_access: controlAccess,
        p_organization_id: organizationId,
        p_override_denied: overrideDenied,
        p_create_missing: createMissing
    });
    return result.rows;
}

export interface RevokedAccessRow {
    external_id: string;
    id: number;
    // Null: the row was deleted.
    control_access: number | null;
    access_changed_at: Date;
}

// One owner group's devices whose access left ALLOWED or whose row was
// deleted, after the keyset position (changed at, row id), oldest change
// first. '' is the group of rows with no organization.
export async function listAccessRevoked(input: {
    organizationId: string;
    afterAt: Date;
    afterId: number;
    limit: number;
}): Promise<RevokedAccessRow[]> {
    const result = await runtime().requireCall()(
        'device.fn_list_access_revoked',
        {
            p_organization_id: input.organizationId,
            p_after_at: input.afterAt,
            p_after_id: input.afterId,
            p_limit: input.limit
        }
    );
    return result.rows;
}

/** Narrow row list for the reconcile: no snapshot column, so no TOAST read. */
export type DeviceRowVersion = Pick<
    get_resp_t,
    'external_id' | 'id' | 'updated'
>;

export async function listDeviceRowVersions(): Promise<DeviceRowVersion[]> {
    const result = await runtime().requireCall()(
        'device.fn_list_row_versions',
        {}
    );
    return result.rows;
}

export async function getBatchByIds(ids: number[]): Promise<get_resp_t[]> {
    runtime().requireCall();
    if (ids.length === 0) return [];
    const result = await runtime().requireCall()(
        'device.fn_fetch_batch_by_ids',
        {
            p_ids: ids
        }
    );
    return result.rows;
}

// Atomic flip-control-access-and-return for a known set of device IDs.
// Closes the (allow_batch + fetch_batch) race where a concurrent delete
// between the two calls leaves DB control_access updated but the row
// missing from the caller's result — desynchronising the in-memory
// pending map.
export async function admitBatchByIds(
    ids: number[],
    controlAccess: 2 | 3,
    organizationId: string
): Promise<get_resp_t[]> {
    runtime().requireCall();
    if (ids.length === 0) return [];
    const result = await runtime().requireCall()(
        'device.fn_admit_batch_by_ids',
        {
            p_ids: ids,
            p_control_access: controlAccess,
            p_organization_id: organizationId
        }
    );
    return result.rows;
}

export async function denyAccessControl(id: number, txId?: number) {
    return await runtime().requireCall()<void>(
        'device.fn_control_access_deny',
        {p_id: id},
        txId
    );
}

export async function userCheck(name: string, password: string) {
    return await runtime().requireCall()<void>('user.fn_get', {
        p_name: name,
        p_password: password
    });
}

export async function userList({
    id,
    name,
    password
}: {
    id?: number;
    name?: string;
    password?: string;
}) {
    return await runtime().requireCall()<{rows: any[]}>('user.fn_get', {
        p_id: id,
        p_name: name,
        p_password: password
    });
}

// Device.Delete: hide, deny and queue the device; the purge worker deletes it.
export async function deviceMarkForPurge(id: number, txId?: number) {
    return await runtime().requireCall()<void>(
        'device.fn_mark_for_purge',
        {p_id: id},
        txId
    );
}

export interface DevicePurgeStep {
    device_id: number;
    external_id: string | null;
    organization_id: string | null;
    outcome: 'batch' | 'purged' | 'busy' | 'failed' | 'skipped';
    relation: string | null;
    removed: number;
    attempts: number | null;
    error_code: string | null;
}

// One purge batch of the oldest due device; null when nothing is due.
export async function devicePurgeStep(input: {
    rows: number;
    retryAfterMs: number;
}): Promise<DevicePurgeStep | null> {
    const result = await runtime().requireCall()<{rows: DevicePurgeStep[]}>(
        'device.fn_purge_step',
        {p_rows: input.rows, p_retry_after_ms: input.retryAfterMs}
    );
    const step = result?.rows?.[0];
    return step ? {...step, removed: Number(step.removed)} : null;
}

export interface DevicePurgeStats {
    pending: number;
    oldestAgeS: number;
    stuck: number;
    oldestExternalId: string | null;
    oldestOrganizationId: string | null;
}

export async function devicePurgeStats(
    stuckAttempts: number
): Promise<DevicePurgeStats> {
    const result = await runtime().requireCall()<{
        rows: {
            pending: string;
            oldest_age_s: number;
            stuck: string;
            oldest_external_id: string | null;
            oldest_organization_id: string | null;
        }[];
    }>('device.fn_purge_stats', {p_stuck_attempts: stuckAttempts});
    const row = result?.rows?.[0];
    return {
        pending: Number(row?.pending ?? 0),
        oldestAgeS: Number(row?.oldest_age_s ?? 0),
        stuck: Number(row?.stuck ?? 0),
        oldestExternalId: row?.oldest_external_id ?? null,
        oldestOrganizationId: row?.oldest_organization_id ?? null
    };
}

// External ids of devices waiting for their purge.
export async function listMarkedForPurge(): Promise<string[]> {
    const result = await runtime().requireCall()<{
        rows: {external_id: string}[];
    }>('device.fn_list_marked_for_purge', {});
    return (result?.rows ?? []).map((row) => row.external_id);
}

// Soft delete: hide the device but keep its id and history (reversible).
export async function deviceRetire(shellyID: string) {
    const device = (await get(shellyID))[0];
    if (!device) throw new Error(`Device ${shellyID} not found`);
    return await runtime().requireCall()<void>('device.fn_retire', {
        p_id: device.id
    });
}

export async function deviceRestore(shellyID: string) {
    const device = (await get(shellyID))[0];
    if (!device) throw new Error(`Device ${shellyID} not found`);
    return await runtime().requireCall()<void>('device.fn_restore', {
        p_id: device.id
    });
}

export async function listRetiredDevices(organizationId: string) {
    return await runtime().requireCall()<{rows: RetiredDeviceRow[]}>(
        'device.fn_list_retired',
        {p_organization_id: organizationId}
    );
}

// External ids of every retired device — loaded once at boot to seed the
// in-memory retired set that hides them from live device lists.
export async function loadRetiredExternalIds(): Promise<string[]> {
    const result = await runtime().requireCall()<{
        rows: {external_id: string}[];
    }>('device.fn_list_retired_all', {});
    return (result?.rows ?? []).map((row) => row.external_id);
}

export async function store(shellyID: string, data: any, txId?: number) {
    return await runtime().requireCall()(
        'device.fn_add',
        {p_external_id: shellyID, p_jdoc: data},
        txId
    );
}

/** Has the stored-procedure bridge (or a test stub) been installed? */
export function isDbMethodReady(): boolean {
    return Boolean(runtime().callDbMethod);
}

export async function callMethod(method: string, params: any, txId?: number) {
    const call = runtime().callDbMethod;
    if (!call) {
        throw new Error(
            tuning.db.underNodeTest
                ? `callMethod called with no db stub. In tests, call __setCallDbMethodForTests(async (m, p) => ...) before exercising this code path. Failing SP: ${method}`
                : 'Database not ready'
        );
    }
    return await call(method, params, txId);
}

// Clear leftover rows in migration.locks. The table is append-only —
// crashes can leave a count mismatch that blocks future runs, so we
// purge under the advisory lock before letting migration() proceed.
async function clearStaleMigrationLocks(
    client: Client,
    schema: string,
    database: string
): Promise<void> {
    try {
        const {rowCount} = await client.query(
            `DELETE FROM "${database}"."${schema}"."migration.locks"`
        );
        if (rowCount && rowCount > 0) {
            runtime().logger.info(
                'Cleared %d migration lock row(s) before migration run',
                rowCount
            );
        }
    } catch (err: any) {
        if (err?.code === '42P01') {
            runtime().logger.debug(
                'migration.locks not present yet (first boot)'
            );
        } else {
            runtime().logger.warn(
                'Stale-lock clear failed (continuing): %s',
                err?.message ?? String(err)
            );
        }
    }
}

async function normalizeMigrationLedgerNames(
    client: Client,
    schema: string,
    database: string
): Promise<void> {
    const table = migrationLedgerTable(database, schema);
    try {
        const {rows} = await client.query<{id: number; name: string}>(
            `SELECT id, name FROM ${table} WHERE name LIKE '%${MIGRATION_PATH_MARKER}%'`
        );
        let updated = 0;
        for (const row of rows) {
            const normalized = normalizeMigrationLedgerName(row.name);
            if (normalized === row.name) continue;
            const result = await client.query(
                `UPDATE ${table} SET name = $1 WHERE id = $2 AND name = $3`,
                [normalized, row.id, row.name]
            );
            updated += result.rowCount ?? 0;
        }
        if (updated > 0) {
            runtime().logger.info(
                'Canonicalized %d migration ledger row(s)',
                updated
            );
        }
    } catch (err: any) {
        if (err?.code === '42P01') {
            runtime().logger.debug(
                'migration.list not present yet (first boot)'
            );
        } else {
            throw err;
        }
    }
}

// Drop INVALID indexes left by a failed build so the migrations rebuild them.
async function dropInvalidIndexes(
    connection: NonNullable<config_rc_t['internalStorage']>['connection']
): Promise<InvalidIndex[]> {
    const client = new Client(withMigrationTimeouts(connection));
    await client.connect();
    try {
        const dropped: InvalidIndex[] = [];
        for (const index of await findInvalidIndexes(client, LINKED_SCHEMAS)) {
            try {
                await dropIndex(client, index);
                dropped.push(index);
                runtime().logger.warn(
                    'Dropped invalid index %s.%s so migrations can rebuild it',
                    index.schema,
                    index.name
                );
            } catch (err) {
                runtime().logger.error(
                    'Could not drop invalid index %s.%s',
                    index.schema,
                    index.name,
                    {err}
                );
            }
        }
        return dropped;
    } finally {
        await client.end();
    }
}

async function reportUnrebuiltIndexes(
    connection: NonNullable<config_rc_t['internalStorage']>['connection'],
    dropped: readonly InvalidIndex[]
): Promise<void> {
    if (dropped.length === 0) return;
    const client = new Client(connection);
    await client.connect();
    try {
        for (const index of await findUnrebuiltIndexes(client, dropped)) {
            runtime().logger.error(
                'Invalid index %s.%s was dropped and no migration rebuilt it. Rebuild it with: %s',
                index.schema,
                index.name,
                index.definition
            );
        }
    } finally {
        await client.end();
    }
}

// Acquire a postgres advisory lock, clear stale rows, run migrations,
// release the lock. Two processes booting concurrently serialize here
// (pg_advisory_lock blocks until the holder releases).
export async function runMigrationsUnderLock(
    config: NonNullable<config_rc_t['internalStorage']>
): Promise<void> {
    const lockClient = new Client(config.connection);
    // A dropped connection while idle-holding the advisory lock emits 'error';
    // with no listener node-postgres throws it as an uncaughtException.
    lockClient.on('error', (err) =>
        runtime().logger.warn('migration lock client error', {err})
    );
    try {
        await lockClient.connect();
        await lockClient.query(
            `SELECT pg_advisory_lock(${MIGRATION_ADVISORY_LOCK_KEY})`
        );
        runtime().logger.debug('migration advisory lock acquired');

        const schema = config.schema || 'migration';
        const database = config.connection.database || 'fleet';
        await normalizeMigrationLedgerNames(lockClient, schema, database);
        const droppedIndexes: InvalidIndex[] = [];

        const migrationConfig = {
            ...config,
            connection: withMigrationTimeouts(config.connection)
        };
        const {
            migrationLockRetries: retries,
            migrationLockRetryDelayMs: delayMs
        } = tuning.db;
        const migrationStart = Date.now();
        try {
            await runWithLockRetries(
                async () => {
                    // A failed run leaves its lock row behind; clear it first.
                    await clearStaleMigrationLocks(
                        lockClient,
                        schema,
                        database
                    );
                    // A concurrent build that timed out on a lock left an INVALID index the rerun would skip.
                    droppedIndexes.push(
                        ...(await dropInvalidIndexes(config.connection))
                    );
                    return await runMigrationAttempt(migrationConfig);
                },
                {
                    retries,
                    delayMs,
                    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
                    onRetry: (attempt, message) =>
                        runtime().logger.warn(
                            'Migration waited too long for a lock (run %d of %d): %s. Retrying in %dms',
                            attempt,
                            retries + 1,
                            message,
                            delayMs
                        )
                }
            );
            runtime().logger.info(
                'Database migrations completed in %dms',
                Date.now() - migrationStart
            );
            await reportUnrebuiltIndexes(config.connection, droppedIndexes);
        } catch (err: any) {
            runtime().logger.error('Migration failed %s', err.message);
            throw err;
        }
    } finally {
        // Surface unlock failures — silent unlock leaves the session
        // lock held and can deadlock the next pod's boot.
        try {
            await lockClient.query(
                `SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_KEY})`
            );
        } catch (err) {
            runtime().logger.warn(
                'pg_advisory_unlock failed — next boot may block on advisory lock',
                {err}
            );
        }
        try {
            await lockClient.end();
        } catch (err) {
            runtime().logger.warn('migration lock client close failed', {err});
        }
    }
}

function buildCallDbMethod(
    bridge: PostgresStoredProcedureBridge
): DbMethodCaller {
    return async function invokeDatabaseMethod<T = any>(
        name: string,
        params: any,
        txId?: number
    ): Promise<T> {
        if (name === 'tx') {
            return {
                async begin(label?: string) {
                    assertNoOpenSharedPoolTransaction('BEGIN');
                    return await bridge.beginTransaction(label);
                },
                async end(id: number, action: 'COMMIT' | 'ROLLBACK') {
                    return await bridge.endTransaction(id, action);
                }
            } as T;
        }
        if (!txId) assertNoOpenSharedPoolTransaction(name);
        const timed = Observability.getLevel() >= 2;
        const t0 = timed ? performance.now() : 0;
        try {
            const result = await bridge.call(name, params, txId);
            if (timed)
                Observability.recordDbTiming(name, performance.now() - t0);
            return result as T;
        } catch (error) {
            if (
                error instanceof StoredProcedureBridgeError &&
                error.code === 'DB_METHOD_NOT_FOUND'
            ) {
                throw new Error('MethodNotFound', {cause: error});
            }
            throw error;
        }
    };
}

function registerDbPoolStats(pool: PriorityPool): void {
    Observability.registerModule('dbPool', {
        stats: () => {
            const stats = priorityPoolStats(pool);
            return {
                total: stats.totalCount,
                idle: stats.idleCount,
                waiting: stats.waitingCount,
                foregroundWaiting: stats.foregroundWaiting,
                backgroundWaiting: stats.backgroundWaiting,
                foregroundCheckedOut: stats.foregroundCheckedOut,
                backgroundCheckedOut: stats.backgroundCheckedOut
            };
        },
        topology: {
            role: 'sink',
            cluster: 'storage',
            upstreams: ['statusQueue', 'emSync', 'audit', 'geo', 'uiClients'],
            label: 'Database',
            description:
                'PostgreSQL connection pool for stored procedures and SQL',
            route: '/monitoring/database'
        }
    });
}

async function createMainDatabaseBridge(
    pool: PriorityPool,
    schemas: readonly string[]
): Promise<PostgresStoredProcedureBridge> {
    try {
        return await databaseTools().bridges.create({
            pool,
            schemas,
            onPoolError: (error) => {
                runtime().logger.error('postgres pool idle-client error', {
                    err: error
                });
            }
        });
    } catch (error) {
        await pool.end();
        throw error;
    }
}

function registerDbRuntimeStats(): void {
    Observability.registerModule('dbRuntime', {
        stats: () => {
            const snap = getDbRuntimeSnapshot();
            return {
                status: snap.status,
                statusCode: snap.statusCode,
                checkedAt: snap.checkedAt,
                checkAgeSeconds: snap.checkAgeSeconds,
                lastSuccessfulAt: snap.lastSuccessfulAt,
                lastSuccessfulAgeSeconds: snap.lastSuccessfulAgeSeconds,
                postgresVersion: snap.postgresVersion,
                postgresMajor: snap.postgresMajor,
                timescaleVersion: snap.timescaleVersion,
                rawRetentionSeconds: snap.rawRetentionSeconds,
                expectedTimescaleImage: snap.expectedTimescaleImage,
                expectedTimescaleVersion: snap.expectedTimescaleVersion,
                error: snap.error
            };
        },
        topology: {
            role: 'sink',
            cluster: 'storage',
            upstreams: ['dbPool'],
            label: 'Database Runtime',
            description:
                'Live PostgreSQL and TimescaleDB runtime version check',
            route: '/monitoring/activity',
            criticality: 'high',
            dataClasses: ['runtime_identity']
        }
    });
}

async function refreshDbRuntimeStats(): Promise<void> {
    const pool = runtime().sharedPool;
    if (!pool) return;
    try {
        const [pgVersion, timescaleVersion, rawRetention] = await Promise.all([
            pool.query<{version: string}>(
                `SELECT current_setting('server_version') AS version`
            ),
            pool.query<{version: string}>(
                `SELECT COALESCE((SELECT extversion FROM pg_extension WHERE extname = 'timescaledb'), '') AS version`
            ),
            pool
                .query<{seconds: number}>(
                    `SELECT EXTRACT(EPOCH FROM device_em.fn_stats_retention_interval())::bigint AS seconds`
                )
                .catch(() => ({rows: []}))
        ]);
        const snap = buildDbRuntimeSnapshot({
            postgresVersion: pgVersion.rows[0]?.version ?? '',
            timescaleVersion: timescaleVersion.rows[0]?.version ?? '',
            rawRetentionSeconds: Number(rawRetention.rows[0]?.seconds ?? -1),
            expectedTimescaleImage: readExpectedTimescaleImage()
        });
        setDbRuntimeSnapshot(snap);
        Observability.setGauge('db_runtime_status', snap.statusCode);
        Observability.setGauge(
            'db_runtime_timescale_match',
            snap.status === 'ok' ? 1 : snap.status === 'unknown' ? -1 : 0
        );
        Observability.setGauge('db_runtime_postgres_major', snap.postgresMajor);
        const warningKey = `${snap.status}:${snap.timescaleVersion}:${snap.expectedTimescaleVersion}`;
        if (
            (snap.status === 'stale' || snap.status === 'mismatch') &&
            warningKey !== runtime().lastDbRuntimeWarning
        ) {
            runtime().lastDbRuntimeWarning = warningKey;
            runtime().logger.warn(
                'DB runtime version mismatch: expected TimescaleDB %s from %s, actual extension is %s',
                snap.expectedTimescaleVersion || 'unknown',
                snap.expectedTimescaleImage || 'manifest unavailable',
                snap.timescaleVersion || 'missing'
            );
        }
    } catch (err) {
        const snap = buildDbRuntimeErrorSnapshot(formatError(err));
        setDbRuntimeSnapshot(snap);
        Observability.setGauge('db_runtime_status', snap.statusCode);
        Observability.setGauge('db_runtime_timescale_match', 0);
        runtime().logger.warn(
            'DB runtime version check failed: %s',
            snap.error
        );
    }
}

function startDbRuntimeRefresh(): void {
    void refreshDbRuntimeStats();
    if (runtime().dbRuntimeRefreshTimer) return;
    runtime().dbRuntimeRefreshTimer = setInterval(
        () => void refreshDbRuntimeStats(),
        5 * 60 * 1000
    );
    runtime().dbRuntimeRefreshTimer?.unref?.();
}

// Bound how long a migration may queue for a table lock and run per statement.
function withMigrationTimeouts<T extends Record<string, unknown>>(
    connection: T
): T & {lock_timeout?: number; statement_timeout?: number} {
    const lockTimeoutMs = tuning.db.migrationLockTimeoutMs;
    return {
        ...withStatementTimeout(
            connection,
            tuning.db.migrationStatementTimeoutMs
        ),
        ...(lockTimeoutMs > 0 ? {lock_timeout: lockTimeoutMs} : {})
    };
}

export function withStatementTimeout<T extends Record<string, unknown>>(
    connection: T,
    timeoutMs: number
): T & {statement_timeout?: number} {
    return {
        ...connection,
        ...(timeoutMs > 0 ? {statement_timeout: timeoutMs} : {})
    };
}

// Test seam: the lock-clear-migrate sequence on a real database, without
// the pools and bridges initDatabase builds around it.
export function __runMigrationsUnderLockForTests(
    config: NonNullable<config_rc_t['internalStorage']>
): Promise<void> {
    return runMigrationsUnderLock(config);
}

// Kinds that may pass their cap on connections nothing else waits for.
// Not em-history: its borrowed connections held live status writes in the queue.
export const SHARED_POOL_BORROWING_WORKLOADS: readonly string[] = ['em-sync'];

// Stored procedures and plain SQL draw from this one pool, so background work
// on either path may use any connection but the foreground reserve.
export async function openSharedDatabasePool(
    poolConfig: PoolConfig,
    schemas: readonly string[]
): Promise<void> {
    const pool = new PriorityPool(
        {
            application_name: 'fleet-shared',
            Client: ArrayParamClient,
            ...poolConfig
        },
        tuning.db.foregroundReserve,
        {
            caps: tuning.db.workloadCaps,
            borrowing: SHARED_POOL_BORROWING_WORKLOADS
        },
        new DbCheckoutGateFactory()
    );
    watchDbGate('shared', pool);
    watchPoolConnections('shared', pool);
    startHoldPeaks();
    // The bridge logs each idle-client error; the counter is for dashboards.
    pool.on('error', () => {
        Observability.incrementCounter('pg_pool_idle_errors');
    });
    const bridge = await createMainDatabaseBridge(pool, schemas);
    runtime().mainDbBridge = bridge;
    runtime().sharedPool = pool;
    runtime().callDbMethod = buildCallDbMethod(bridge);
    registerDbPoolStats(pool);
}

export async function initDatabase(
    storageConfig: config_rc_t['internalStorage']
) {
    runtime().logger.debug('init started');
    // Shallow copy so reassigning .cwd below doesn't mutate the caller's
    // config. Nested .connection is intentionally shared with the caller.
    const config = Object.assign({}, storageConfig);

    if (!config || Object.keys(config).length === 0) {
        runtime().logger.warn('init config error, no postgres config found');
        return;
    }

    if (config.migrationMode === 'verify') {
        await databaseTools().privileges.verifyRuntimeDatabase(
            config.connection,
            config.cwd
        );
    } else if (config.migrationMode && config.migrationMode !== 'run') {
        throw new Error('DATABASE_MIGRATION_MODE_INVALID');
    } else if (config?.cwd) {
        await runMigrationsUnderLock(config);
    }

    // One statement ceiling for every pooled call; 0 disables. Transactions
    // set their own with FM_DB_TX_STATEMENT_TIMEOUT_MS.
    const queryTimeoutMs = envInt(
        'FM_DB_QUERY_STATEMENT_TIMEOUT_MS',
        30_000,
        0
    );
    const connection = withStatementTimeout(config.connection, queryTimeoutMs);
    await openSharedDatabasePool(connection, config.link.schemas);
    registerDbRuntimeStats();
    startDbRuntimeRefresh();
    startDbStats(queryRows, {
        intervalMs: envInt('FM_OBSERVABILITY_DBSTAT_INTERVAL_MS', 30_000),
        expensiveIntervalMs: envInt(
            'FM_OBSERVABILITY_DBSTAT_EXPENSIVE_INTERVAL_MS',
            5 * 60_000
        ),
        topN: envInt('FM_OBSERVABILITY_DBSTAT_TOPN', 50),
        topModels: envInt('FM_OBSERVABILITY_DBSTAT_TOP_MODELS', 20)
    });

    runtime().logger.debug('init finished');
}

// ==================== DEVICE↔ORG LINK ====================

export async function setDeviceOrganization(
    externalId: string,
    organizationId: string
): Promise<void> {
    await runtime().requireCall()<{rows: unknown[]}>(
        'device.fn_list_set_organization',
        {
            p_external_id: externalId,
            p_organization_id: organizationId
        }
    );
}

/**
 * Batch counterpart of setDeviceOrganization. One round-trip for all ids.
 * Returns the external_ids that matched a row (others were unknown to FM).
 */
export async function setDeviceOrganizationBatch(
    externalIds: string[],
    organizationId: string
): Promise<string[]> {
    runtime().requireCall();
    if (externalIds.length === 0) return [];
    const result = await runtime().requireCall()<{
        rows: Array<{external_id: string}>;
    }>('device.fn_list_set_organization_batch', {
        p_external_ids: externalIds,
        p_organization_id: organizationId
    });
    return result.rows.map((r) => r.external_id);
}

export async function listDeviceOrganizationPairs(): Promise<
    Array<{external_id: string; organization_id: string}>
> {
    const result = await runtime().requireCall()<{
        rows: {external_id: string; organization_id: string}[];
    }>('device.fn_list_organization_pairs', {});
    return result.rows;
}

// ==================== GROUP HELPERS (new organization.* schema) ====================

export interface DeviceMembershipRow {
    subject_id: string;
    group_ids: number[];
    location_id: number | null;
    tag_ids: number[];
    tag_keys: string[];
}

export interface LocationParentRow {
    id: number;
    parent_location_id: number | null;
}

/** Per-device groups+location+tags in one round-trip. */
export async function listDeviceMemberships(
    organizationId: string
): Promise<DeviceMembershipRow[]> {
    // A read, so it stays off the main pool that device writes share.
    return Observability.timeAuthzRebuild('device_memberships', () =>
        queryRows<DeviceMembershipRow>(
            'SELECT subject_id, group_ids, location_id, tag_ids, tag_keys FROM organization.fn_device_memberships($1)',
            [organizationId]
        )
    );
}

/** Source-of-truth shellyID set for an org — bounds `scope: 'ALL'` to caller's org. */
export async function listOrgDevices(
    organizationId: string
): Promise<string[]> {
    const result = await runtime().requireCall()<{
        rows: Array<{external_id: string}>;
    }>('device.fn_list_shelly_ids_by_org', {p_organization_id: organizationId});
    return result.rows.map((r) => r.external_id);
}

/** Location id to parent id for hierarchy-aware permission checks. */
export async function listLocationParents(
    organizationId: string
): Promise<LocationParentRow[]> {
    runtime().requireCall();
    const LIMIT = envInt('FM_LOCATION_PARENTS_MAX_ROWS', 10_000, 100);
    const result = await Observability.timeAuthzRebuild(
        'location_parents',
        () =>
            runtime().requireCall()<{
                rows: Array<
                    LocationParentRow & {total_count?: number | string}
                >;
            }>('organization.fn_location_list', {
                p_organization_id: organizationId,
                p_parent_id: null,
                p_roots_only: false,
                p_limit: LIMIT,
                p_offset: 0,
                p_allowed_ids: null,
                p_include_summary: false
            })
    );
    const rows = result.rows ?? [];
    if (rows.length >= LIMIT) {
        runtime().logger.warn(
            'listLocationParents hit limit=%d for org %s — hierarchy may be incomplete',
            LIMIT,
            organizationId
        );
    }
    return rows
        .filter((r) => typeof r.id === 'number')
        .map((r) => ({
            id: r.id,
            parent_location_id: r.parent_location_id ?? null
        }));
}

/** Place a group is assigned to, so its devices count as inside that place. */
export async function listGroupLocationAssignments(
    organizationId: string
): Promise<Array<{group_id: number; location_id: number}>> {
    const rows = await Observability.timeAuthzRebuild(
        'group_location_assignments',
        () =>
            queryRows<{subject_id: string; location_id: number}>(
                `SELECT subject_id, location_id
           FROM organization.location_assignments
          WHERE organization_id = $1 AND subject_type = 'group'`,
                [organizationId]
            )
    );
    return rows
        .map((r) => ({
            group_id: Number(r.subject_id),
            location_id: r.location_id
        }))
        .filter((r) => Number.isInteger(r.group_id));
}

/** Flat device-membership lookup for access-control reverse index. */
export async function listGroupDeviceMemberships(
    organizationId: string,
    groupIds?: number[]
): Promise<Array<{group_id: number; subject_id: string}>> {
    runtime().requireCall();
    const result = await Observability.timeAuthzRebuild(
        'group_device_memberships',
        () =>
            runtime().requireCall()<{
                rows: {group_id: number; subject_id: string}[];
            }>('organization.fn_group_device_memberships', {
                p_organization_id: organizationId,
                p_group_ids: groupIds ?? null
            })
    );
    return result.rows;
}

/** Add device subjects to a group (used by WaitingRoomComponent on approve). */
export async function groupAddDevicesBatch(
    organizationId: string,
    groupId: number,
    shellyIds: string[]
): Promise<number> {
    runtime().requireCall();
    if (shellyIds.length === 0) return 0;
    const subjectTypes = new Array(shellyIds.length).fill('device');
    const result = await runtime().requireCall()<{rows: unknown[]}>(
        'organization.fn_group_add_members_batch',
        {
            p_organization_id: organizationId,
            p_group_id: groupId,
            p_subject_types: subjectTypes,
            p_subject_ids: shellyIds
        }
    );
    return result.rows?.length ?? 0;
}

// ==================== VIRTUAL COMPONENT DECORATION META ====================

export interface VirtualMetadataRow {
    organization_id: string;
    // The row keys off the logical device id; host_shelly_id is the label.
    host_device_id: number;
    host_shelly_id: string;
    component_key: string;
    glyph: string | null;
    color: string | null;
    gradient: Record<string, unknown> | null;
    promoted_at: string | null;
    image_path: string | null;
    measurement: Record<string, unknown> | null;
    created: string;
    updated: string;
}

interface VirtualMetaTarget {
    organizationId: string;
    hostShellyId: string;
    componentKey: string;
}

interface VirtualMetaSetFields {
    glyph?: string | null;
    color?: string | null;
    gradient?: Record<string, unknown> | null;
    promotedAt?: Date | null;
    imagePath?: string | null;
    /** Typed at the API boundary; persisted opaquely as JSONB. */
    measurement?: object | null;
}

interface VirtualMetaClearFlags {
    clearGlyph?: boolean;
    clearColor?: boolean;
    clearGradient?: boolean;
    clearPromoted?: boolean;
    clearImage?: boolean;
    clearMeasurement?: boolean;
}

export async function virtualMetaSet(
    target: VirtualMetaTarget,
    fields: VirtualMetaSetFields
): Promise<VirtualMetadataRow> {
    const result = await runtime().requireCall()<{rows: VirtualMetadataRow[]}>(
        'device.fn_virtual_meta_set',
        {
            p_organization_id: target.organizationId,
            p_host_shelly_id: target.hostShellyId,
            p_component_key: target.componentKey,
            p_glyph: fields.glyph ?? null,
            p_color: fields.color ?? null,
            p_gradient: fields.gradient ?? null,
            p_promoted_at: fields.promotedAt ?? null,
            p_image_path: fields.imagePath ?? null,
            p_measurement: fields.measurement ?? null
        }
    );
    const row = result.rows[0];
    if (!row) throw new Error('virtualMetaSet returned no row');
    return row;
}

export async function virtualMetaClear(
    target: VirtualMetaTarget,
    flags: VirtualMetaClearFlags
): Promise<VirtualMetadataRow | null> {
    const result = await runtime().requireCall()<{rows: VirtualMetadataRow[]}>(
        'device.fn_virtual_meta_clear',
        {
            p_organization_id: target.organizationId,
            p_host_shelly_id: target.hostShellyId,
            p_component_key: target.componentKey,
            p_clear_glyph: flags.clearGlyph ?? false,
            p_clear_color: flags.clearColor ?? false,
            p_clear_gradient: flags.clearGradient ?? false,
            p_clear_promoted: flags.clearPromoted ?? false,
            p_clear_image: flags.clearImage ?? false,
            p_clear_measurement: flags.clearMeasurement ?? false
        }
    );
    return result.rows[0] ?? null;
}

export async function virtualMetaDelete(
    target: VirtualMetaTarget
): Promise<void> {
    await runtime().requireCall()('device.fn_virtual_meta_delete', {
        p_organization_id: target.organizationId,
        p_host_shelly_id: target.hostShellyId,
        p_component_key: target.componentKey
    });
}

export async function virtualMetaFetch(
    organizationId: string,
    hostShellyId: string
): Promise<VirtualMetadataRow[]> {
    const result = await runtime().requireCall()<{rows: VirtualMetadataRow[]}>(
        'device.fn_virtual_meta_fetch',
        {
            p_organization_id: organizationId,
            p_host_shelly_id: hostShellyId
        }
    );
    return result.rows;
}

export async function virtualMetaListPromoted(
    organizationId: string
): Promise<VirtualMetadataRow[]> {
    const result = await runtime().requireCall()<{rows: VirtualMetadataRow[]}>(
        'device.fn_virtual_meta_list_promoted',
        {p_organization_id: organizationId}
    );
    return result.rows;
}

/** Build a libpq connection string from the storage config. */
export function buildConnectionString(
    storageConfig: config_rc_t['internalStorage']
): string | undefined {
    const c = storageConfig?.connection;
    if (!c) return undefined;
    const user = encodeURIComponent(c.user);
    const pwd = encodeURIComponent(c.password ?? '');
    const host = c.host;
    const port = c.port ?? 5432;
    const db = encodeURIComponent(c.database);
    return `postgres://${user}:${pwd}@${host}:${port}/${db}`;
}

// Release the pg pool on SIGTERM. Prevents orphan Postgres connections
// when the process exits before GC finalizers run.
export async function shutdown(): Promise<void> {
    stopDbStats();
    const timer = runtime().dbRuntimeRefreshTimer;
    if (timer) {
        clearInterval(timer);
        runtime().dbRuntimeRefreshTimer = undefined;
    }
    // The bridge owns the shared pool and ends it once, after its rollbacks.
    const bridge = runtime().mainDbBridge;
    const pool = runtime().sharedPool;
    if (bridge) {
        try {
            await bridge.stop();
        } catch (err) {
            runtime().logger.warn('database pool stop() failed', {err});
        }
    } else if (pool) {
        try {
            await pool.end();
        } catch (err) {
            runtime().logger.warn('database pool stop() failed', {err});
        }
    }
    runtime().sharedPool = undefined;
    runtime().mainDbBridge = undefined;
}
