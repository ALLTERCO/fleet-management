import type {
    DbCaller,
    EnergyStatsRow
} from '../../public/types/energy.statsRow.types';

/** Resolve a list of shellyIDs to internal ids (and the inverse map). */
export type DeviceIdResolver = (
    shellyIDs: string[]
) => Promise<{internalIds: number[]; idMap: Record<number, string>}>;

/** Fetch a group's device shellyIDs; groups are org-scoped, so the caller passes the org */
type GroupDeviceResolver = (
    groupId: number,
    organizationId: string
) => Promise<string[]>;

/** Return every in-memory device the backend currently has — used for fleet scope. */
type FleetDeviceSnapshot = () => Array<{id: number; shellyID: string}>;

/** Cache sizing — TTLs + bounded LRU entry caps. */
export interface EnergyCacheConfig {
    idMapTtlMs: number;
    idMapMaxEntries: number;
}

export interface RollupReadConfig {
    waitMs: number;
    pollMs: number;
}

export interface RollupReadScheduler {
    now(): number;
    sleep(ms: number): Promise<void>;
}

/** Rollup work by state: scheduled work makes a period provisional, not incomplete */
export interface RollupBacklogInScope {
    ready: number;
    scheduled: number;
    held: Readonly<Record<string, number>>;
    abandoned: Readonly<Record<string, number>>;
}

/** An open incomplete EM history range, as the completeness check stores it. */
export interface EmIncompleteRange {
    device: number;
    channel: number;
    kind: 'missing_records' | 'counter_mismatch';
    tag: string;
    from: Date;
    to: Date;
    expectedWh: number | null;
    storedWh: number | null;
}

/** One read of open ranges: at most the limit, plus how many exist in all. */
export interface EmIncompleteRangePage {
    ranges: EmIncompleteRange[];
    totalCount: number;
}

export interface EnergyRepositoryDeps {
    resolveDeviceIds: DeviceIdResolver;
    groupDevices: GroupDeviceResolver;
    fleetDevices: FleetDeviceSnapshot;
    callDb: DbCaller;
    /** Optional — falls back to DEFAULT_CACHE_CONFIG when omitted. */
    cacheConfig?: EnergyCacheConfig;
    /** Production report consistency guard. */
    rollupReadConfig?: RollupReadConfig;
    /** Time boundary for the consistency guard; injectable for deterministic tests. */
    rollupReadScheduler?: RollupReadScheduler;
}

export interface ReportStatsOpts {
    internalIds: readonly number[];
    from: Date;
    to: Date;
    tags: readonly string[];
    bucket: string;
    timezone?: string;
    /** Commodity filter (electricity/water/heat). Omitted → all. */
    commodity?: string;
    /** Electrical-source filter (ac_mains/…). Omitted → all. */
    electricalSource?: string;
    perDevice: boolean;
    limit?: number;
    offset?: number;
}

/** One bucket of device-total average power (W or VA), phases already summed. */
export interface DevicePowerAvgRow {
    /** timestamptz — the pg driver hands back a Date, not a string. */
    bucket: string | Date;
    device: number;
    avg_w: number | string;
}

/** One 15-minute energy bucket for one device channel — the cost-pass grain. */
export interface Energy15minByChannelRow {
    /** timestamptz: the pg driver hands back a Date; fixtures pass ISO text. */
    bucket: Date | string;
    device: number;
    channel: number;
    tag: string;
    energy_wh: number;
}

/** One stored-totals stats read: why it took the path it did, its rows, and in shadow the 15-minute rows. */
export interface EnergyTotalsStatsRead {
    reason: string;
    rows: EnergyStatsRow[];
    old: EnergyStatsRow[];
}

export interface OperationalMetric15minByChannelRow {
    bucket: string | Date;
    device: number;
    channel: number;
    tag: string;
    value: number | string;
}

// One stored point per (device, channel, phase, tag, domain); rollup drops componentKey
export interface MeasurementPointHistoryRow {
    device: number;
    channel: number;
    phase: string;
    tag: string;
    domain: string;
    sum_val: number;
    sample_count: number;
    sample_ts: string;
}

export interface EmSyncStatusRow {
    device: number;
    channel: number;
    sync_created: number | string | null;
    rollup_pending: number | string;
    oldest_rollup_dirty: string | null;
    rollup_scheduled: number | string;
}
