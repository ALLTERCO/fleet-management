/** Persistence for Energy.*; capped absolute-TTL id caches stop reconnect-storm growth */

import {bucketUsesRollup} from '@platform/config/energy';
import {incrementCounter} from '@platform/observability/Observability';
import {sleep} from '@platform/shared/services/sleep';

import {
    type EnergyRepositoryKind,
    energyRepositoryOf,
    setEnergyRepository
} from '../../application/services/ports/energyRepository.slot';
import {METRIC} from '../../application/types/energyMetrics.types';
import {readEmCounterEnergy} from '../../application/utils/energyEmCounterEnergy.util';
import {
    hasBlockedRollup,
    parseRollupBacklog,
    reportMemoryDbCaller,
    toIncompleteRange,
    totalCountOf
} from '../../application/utils/energyRepository.util';

import type {EmCounterEnergy} from '../../application/types/energyEmCounterEnergy.types';
import type {
    DevicePowerAvgRow,
    EmIncompleteRangePage,
    EmSyncStatusRow,
    Energy15minByChannelRow,
    EnergyCacheConfig,
    EnergyRepositoryDeps,
    EnergyTotalsStatsRead,
    MeasurementPointHistoryRow,
    OperationalMetric15minByChannelRow,
    ReportStatsOpts,
    RollupBacklogInScope,
    RollupReadConfig,
    RollupReadScheduler
} from '../../application/types/energyRepository.types';
import type {EmIncompleteRangeRow} from '../../application/types/energyRepositoryRepositories.types';
import type {
    DbCaller,
    EnergyStatsRow
} from '../../public/types/energy.statsRow.types';

/** Default cache sizing for bare construction, matching FM_ENERGY_IDMAP_CACHE_* defaults */
const DEFAULT_CACHE_CONFIG: EnergyCacheConfig = {
    idMapTtlMs: 60_000,
    idMapMaxEntries: 5_000
};

interface CacheEntry {
    internalIds: readonly number[];
    idMap: Readonly<Record<number, string>>;
    expiresAt: number;
}

interface JoinDateCacheEntry {
    // `found: false` is cached too: an unknown id refuses loudly anyway, stale miss is harmless
    found: boolean;
    joinedAt: Date | null;
    expiresAt: number;
}

export type {DbCaller};

// --- DB row types -------------------------------------------------------

export type {EnergyStatsRow};

interface EnergyStatsByPhaseRow extends EnergyStatsRow {
    phase: 'a' | 'b' | 'c';
}

/** A row of the shared read: a period total, or a 15-minute channel row. */
type StatsOrChannelRow =
    | (EnergyStatsRow & {period: true})
    | (Energy15minByChannelRow & {period: false});

type TotalsStatsRow = EnergyStatsRow & {
    kind: 'plan' | 'row' | 'old';
    reason: string | null;
};

interface CurrentHistoryByChannelRow {
    observed_at: string | Date;
    amps: number | string;
}

/** One stored point's daily energy interval for consumption anomaly evaluation. */
interface DailyConsumptionRow {
    device: number;
    channel: number | null;
    tag: string;
    local_day: string | Date;
    local_day_start: string | Date;
    raw_total: number | string;
    max_bucket_value: number | string;
    observed_buckets: number | string;
    expected_buckets: number | string;
}

export class EnergyRepository {
    readonly #deviceIdCache = new Map<string, CacheEntry>();
    readonly #joinDateCache = new Map<number, JoinDateCacheEntry>();
    readonly #deps: EnergyRepositoryDeps;
    readonly #cacheConfig: EnergyCacheConfig;
    readonly #rollupReadConfig?: RollupReadConfig;
    readonly #rollupReadScheduler: RollupReadScheduler;

    constructor(deps: EnergyRepositoryDeps) {
        this.#deps = deps;
        this.#cacheConfig = deps.cacheConfig ?? DEFAULT_CACHE_CONFIG;
        this.#rollupReadConfig = deps.rollupReadConfig;
        this.#rollupReadScheduler = deps.rollupReadScheduler ?? {
            now: Date.now,
            sleep
        };
    }

    /** Resolves shellyIDs to internal ids, cached by sorted list; expired entries replaced */
    async resolveDevices(shellyIDs: readonly string[]): Promise<{
        readonly internalIds: readonly number[];
        readonly idMap: Readonly<Record<number, string>>;
    }> {
        if (shellyIDs.length === 0) {
            return {internalIds: [], idMap: {}};
        }
        const key = [...shellyIDs].sort().join('\0');
        const now = Date.now();
        const hit = this.#deviceIdCache.get(key);
        if (hit && hit.expiresAt > now) {
            return {internalIds: hit.internalIds, idMap: hit.idMap};
        }
        const resolved = await this.#deps.resolveDeviceIds([...shellyIDs]);
        // Freeze before caching so a caller cannot mutate the shared cached value
        Object.freeze(resolved.internalIds);
        Object.freeze(resolved.idMap);
        const frozen = Object.freeze(resolved);
        this.#storeCacheEntry(key, frozen, now);
        return frozen;
    }

    /** Internal ids to product-wide ids: tariff assignment uses external ids, meters internal */
    async resolveExternalIds(
        internalIds: readonly number[]
    ): Promise<Readonly<Record<number, string>>> {
        if (internalIds.length === 0) return {};
        const res = await this.#deps.callDb('device.fn_resolve_external_ids', {
            p_ids: [...internalIds]
        });
        const rows =
            (res?.rows as Array<{id: number; external_id: string}>) ?? [];
        return Object.fromEntries(rows.map((row) => [row.id, row.external_id]));
    }

    /** Creation time by internal id; unknown devices omitted, not guessed; misses cached too */
    async resolveDeviceJoinDates(
        internalIds: readonly number[]
    ): Promise<ReadonlyMap<number, Date | null>> {
        const joined = new Map<number, Date | null>();
        if (internalIds.length === 0) return joined;
        const now = Date.now();
        const unread: number[] = [];
        for (const internalId of internalIds) {
            const hit = this.#joinDateCache.get(internalId);
            if (!hit || hit.expiresAt <= now) unread.push(internalId);
            else if (hit.found) joined.set(internalId, hit.joinedAt);
        }
        if (unread.length === 0) return joined;
        const res = await this.#deps.callDb('device.fn_device_join_dates', {
            p_ids: unread
        });
        const rows =
            (res?.rows as Array<{
                id: number;
                created: Date | string | null;
            }>) ?? [];
        const answered = new Set<number>();
        for (const row of rows) {
            const joinedAt = row.created ? new Date(row.created) : null;
            this.#storeJoinDate(row.id, true, joinedAt, now);
            joined.set(row.id, joinedAt);
            answered.add(row.id);
        }
        for (const internalId of unread) {
            if (!answered.has(internalId))
                this.#storeJoinDate(internalId, false, null, now);
        }
        return joined;
    }

    async queryEmSyncStatus(
        channels: readonly {device: number; channel: number}[]
    ): Promise<EmSyncStatusRow[]> {
        if (channels.length === 0) return [];
        const result = await this.#deps.callDb('device_em.fn_sync_status_v2', {
            p_devices: channels.map((item) => item.device),
            p_channels: channels.map((item) => item.channel)
        });
        return (result?.rows as EmSyncStatusRow[]) ?? [];
    }

    async queryRollupBacklogInScope(
        internalIds: readonly number[],
        from: Date,
        to: Date
    ): Promise<RollupBacklogInScope> {
        if (internalIds.length === 0)
            return {ready: 0, scheduled: 0, held: {}, abandoned: {}};
        const result = await this.#deps.callDb(
            'device_em.fn_rollup_backlog_in_scope',
            {
                p_devices: [...internalIds],
                p_from: from,
                p_to: to
            }
        );
        return parseRollupBacklog(result?.rows);
    }

    /** Whether nothing is queued, open or missing in the window. */
    async queryEnergyWindowSettled(read: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
        readsEm: boolean;
        anyTag: boolean;
    }): Promise<boolean> {
        const result = await this.#deps.callDb(
            'device_em.fn_energy_window_settled',
            {
                p_devices: [...read.internalIds],
                p_from: read.from,
                p_to: read.to,
                p_tags: [...read.tags],
                p_reads_em: read.readsEm,
                p_any_tag: read.anyTag
            }
        );
        const row = result?.rows[0];
        return (
            typeof row === 'object' &&
            row !== null &&
            'settled' in row &&
            row.settled === true
        );
    }

    /** The synced EM meter channels of the devices: the only channels whose gaps are tracked. */
    async queryEmTrackedChannels(
        internalIds: readonly number[]
    ): Promise<Array<{device: number; channel: number}>> {
        if (internalIds.length === 0) return [];
        const result = await this.#deps.callDb('device_em.fn_last_sync_batch', {
            p_devices: [...internalIds]
        });
        return (
            (result?.rows ?? []) as Array<{
                device: number;
                channel: number | null;
            }>
        ).flatMap((row) =>
            Number.isInteger(row.channel) && Number.isInteger(row.device)
                ? [{device: row.device, channel: row.channel as number}]
                : []
        );
    }

    /** Open incomplete EM ranges overlapping [from, to), never as zero; null limit reads all. */
    async queryEmIncompleteRanges(
        internalIds: readonly number[],
        from: Date,
        to: Date,
        limit: number | null
    ): Promise<EmIncompleteRangePage> {
        if (internalIds.length === 0) return {ranges: [], totalCount: 0};
        const result = await this.#deps.callDb(
            'device_em.fn_em_incomplete_ranges_v2',
            {
                p_devices: [...internalIds],
                p_from: from,
                p_to: to,
                p_limit: limit
            }
        );
        const rows = (result?.rows ?? []) as EmIncompleteRangeRow[];
        return {
            ranges: rows.map(toIncompleteRange),
            totalCount: totalCountOf(rows)
        };
    }

    /** Open ranges the tag rule keeps (rangeMatchesTags, in SQL): one capped page and the exact count. */
    async queryEmIncompleteRangesForTags(read: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
        readsEm: boolean;
        limit: number;
    }): Promise<EmIncompleteRangePage> {
        if (read.internalIds.length === 0) return {ranges: [], totalCount: 0};
        const result = await this.#deps.callDb(
            'device_em.fn_em_incomplete_ranges_for_tags',
            {
                p_devices: [...read.internalIds],
                p_from: read.from,
                p_to: read.to,
                p_tags: [...read.tags],
                p_reads_em: read.readsEm,
                p_limit: read.limit
            }
        );
        const rows = (result?.rows ?? []) as EmIncompleteRangeRow[];
        return {
            ranges: rows.map(toIncompleteRange),
            totalCount: totalCountOf(rows)
        };
    }

    /** Meter counter energy of the devices' EM channels over [from, to). */
    queryEmCounterEnergy(query: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
    }): Promise<EmCounterEnergy[]> {
        return readEmCounterEnergy(this.#deps.callDb, query);
    }

    /** Resolve a group's membership to internal ids + shellyID map. */
    async resolveGroupDevices(
        groupId: number,
        organizationId: string
    ): Promise<{
        readonly internalIds: readonly number[];
        readonly idMap: Readonly<Record<number, string>>;
    }> {
        const shellyIDs = await this.#deps.groupDevices(
            groupId,
            organizationId
        );
        return this.resolveDevices(shellyIDs);
    }

    /** Return the fleet-wide device set. Not cached — DeviceCollector is in-memory. */
    resolveFleetDevices(): {
        internalIds: number[];
        idMap: Record<number, string>;
    } {
        const snapshot = this.#deps.fleetDevices();
        const internalIds: number[] = [];
        const idMap: Record<number, string> = {};
        for (const d of snapshot) {
            if (d.id > 0) {
                internalIds.push(d.id);
                idMap[d.id] = d.shellyID;
            }
        }
        return {internalIds, idMap};
    }

    /** Wraps fn_report_stats; buckets of 15 min or coarser use the rollup, finer read raw */
    async queryEnergyStats(opts: ReportStatsOpts): Promise<EnergyStatsRow[]> {
        if (opts.timezone && bucketUsesRollup(opts.bucket)) {
            if (opts.internalIds.length === 0 || opts.tags.length === 0)
                return [];
            return (await this.queryEnergyStatsWith15minByChannel(opts, []))
                .stats;
        }
        const [baseFn, pagedFn] = bucketUsesRollup(opts.bucket)
            ? [
                  'device_em.fn_report_stats_rollup',
                  'device_em.fn_report_stats_rollup_paged'
              ]
            : ['device_em.fn_report_stats', 'device_em.fn_report_stats_paged'];
        return this.#callReportStats(baseFn, pagedFn, opts);
    }

    /** queryEnergyStats plus queryEnergy15minByChannel of channelTags from one read of the window; raw buckets read twice. */
    async queryEnergyStatsWith15minByChannel(
        opts: ReportStatsOpts,
        channelTags: readonly string[]
    ): Promise<{
        stats: EnergyStatsRow[];
        byChannel: Energy15minByChannelRow[];
    }> {
        if (!bucketUsesRollup(opts.bucket)) {
            const stats = await this.queryEnergyStats(opts);
            const byChannel = await this.queryEnergy15minByChannel({
                ...opts,
                tags: channelTags
            });
            return {stats, byChannel};
        }
        const usePaged = typeof opts.limit === 'number' && opts.limit > 0;
        const res = await this.#deps.callDb(
            opts.timezone
                ? 'device_em.fn_report_stats_rollup_with_15min_by_channel_in_zone'
                : 'device_em.fn_report_stats_rollup_with_15min_by_channel',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to,
                p_tags: [...opts.tags],
                p_bucket: opts.bucket,
                p_per_device: opts.perDevice,
                p_limit: usePaged ? opts.limit : null,
                p_offset: usePaged ? (opts.offset ?? 0) : 0,
                p_commodity: opts.commodity ?? null,
                p_electrical_source: opts.electricalSource ?? null,
                p_channel_tags: channelTags.length ? [...channelTags] : null,
                ...(opts.timezone ? {p_timezone: opts.timezone} : {})
            }
        );
        const stats: EnergyStatsRow[] = [];
        const byChannel: Energy15minByChannelRow[] = [];
        for (const row of (res?.rows as StatsOrChannelRow[]) ?? []) {
            if (row.period) stats.push(row);
            else byChannel.push(row);
        }
        return {stats, byChannel};
    }

    /** queryEnergyStats (paged) from the stored 1 hour, 1 day or 1 month totals; shadow also returns the 15-minute rows of the same snapshot. */
    async queryEnergyTotalsStats(
        opts: ReportStatsOpts,
        shadow: boolean
    ): Promise<EnergyTotalsStatsRead> {
        const usePaged = typeof opts.limit === 'number' && opts.limit > 0;
        const res = await this.#deps.callDb(
            'device_em.fn_energy_totals_stats_paged',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to,
                p_tags: [...opts.tags],
                p_bucket: opts.bucket,
                p_per_device: opts.perDevice,
                p_limit: usePaged ? opts.limit : null,
                p_offset: usePaged ? (opts.offset ?? 0) : 0,
                p_commodity: opts.commodity ?? null,
                p_electrical_source: opts.electricalSource ?? null,
                p_shadow: shadow
            }
        );
        const read: EnergyTotalsStatsRead = {reason: '', rows: [], old: []};
        for (const row of (res?.rows as TotalsStatsRow[]) ?? []) {
            if (row.kind === 'plan') read.reason = row.reason ?? '';
            else if (row.kind === 'row') read.rows.push(row);
            else read.old.push(row);
        }
        return read;
    }

    /** Average power per bucket as a device total; queryEnergyStats gives a per-phase mean */
    async queryDevicePowerAvg(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        bucket: string;
        timezone?: string;
        /** Tag pair for the metric billed: active power or apparent power. */
        phaseTag: string;
        totalTag: string;
    }): Promise<DevicePowerAvgRow[]> {
        if (opts.internalIds.length === 0) return [];
        const method = bucketUsesRollup(opts.bucket)
            ? opts.timezone
                ? 'device_em.fn_device_power_avg_in_zone'
                : 'device_em.fn_device_power_avg'
            : 'device_em.fn_device_power_avg_raw';
        const res = await this.#deps.callDb(method, {
            p_devices: [...opts.internalIds],
            p_from: opts.from,
            p_to: opts.to,
            p_bucket: opts.bucket,
            p_phase_tag: opts.phaseTag,
            p_total_tag: opts.totalTag,
            ...(opts.timezone && bucketUsesRollup(opts.bucket)
                ? {p_timezone: opts.timezone}
                : {})
        });
        return (res?.rows as DevicePowerAvgRow[]) ?? [];
    }

    /** By-phase variant of queryEnergyStats — same raw/rollup routing. */
    async queryEnergyStatsByPhase(
        opts: ReportStatsOpts
    ): Promise<EnergyStatsByPhaseRow[]> {
        if (opts.timezone && bucketUsesRollup(opts.bucket)) {
            return this.#callReportStats(
                'device_em.fn_report_stats_rollup_by_phase_paged_in_zone',
                'device_em.fn_report_stats_rollup_by_phase_paged_in_zone',
                opts
            );
        }
        const [baseFn, pagedFn] = bucketUsesRollup(opts.bucket)
            ? [
                  'device_em.fn_report_stats_rollup_by_phase',
                  'device_em.fn_report_stats_rollup_by_phase_paged'
              ]
            : [
                  'device_em.fn_report_stats_by_phase',
                  'device_em.fn_report_stats_by_phase_paged'
              ];
        return this.#callReportStats(baseFn, pagedFn, opts);
    }

    /** Per-channel 15-min energy at finest grain so cost follows local tariff windows; rollup */
    async queryEnergy15minByChannel(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
        /** Optional clean-axis filters; omitted preserves report all-domain reads. */
        commodity?: string;
        electricalSource?: string;
    }): Promise<Energy15minByChannelRow[]> {
        if (opts.internalIds.length === 0 || opts.tags.length === 0) {
            return [];
        }
        const res = await this.#deps.callDb(
            'device_em.fn_report_energy_15min_by_channel',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to,
                p_tags: [...opts.tags],
                p_commodity: opts.commodity ?? null,
                p_electrical_source: opts.electricalSource ?? null
            }
        );
        return (res?.rows as Energy15minByChannelRow[]) ?? [];
    }

    /** Per-channel instantaneous 15-minute values for operational verdicts. */
    async queryOperationalMetric15minByChannel(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
        commodity?: string;
    }): Promise<OperationalMetric15minByChannelRow[]> {
        if (opts.internalIds.length === 0 || opts.tags.length === 0) return [];
        const res = await this.#deps.callDb(
            'device_em.fn_operational_metric_15min_by_channel',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to,
                p_tags: [...opts.tags],
                p_commodity: opts.commodity ?? null
            }
        );
        return (res?.rows as OperationalMetric15minByChannelRow[]) ?? [];
    }

    /** Raw per-channel current history, the evidence for a sustained overload */
    async queryCurrentHistoryByChannel(opts: {
        internalId: number;
        channel: number;
        from: Date;
        to: Date;
    }): Promise<CurrentHistoryByChannelRow[]> {
        const res = await this.#deps.callDb(
            'device_em.fn_current_history_by_channel',
            {
                p_device: opts.internalId,
                p_channel: opts.channel,
                p_from: opts.from,
                p_to: opts.to
            }
        );
        return (res?.rows as CurrentHistoryByChannelRow[]) ?? [];
    }

    /** SQL owns organization isolation and local-day/DST bucketing for daily point energy. */
    async queryDailyConsumption(opts: {
        organizationId: string;
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
        timezone: string;
    }): Promise<DailyConsumptionRow[]> {
        if (opts.internalIds.length === 0 || opts.tags.length === 0) {
            return [];
        }
        const res = await this.#deps.callDb('device_em.fn_daily_consumption', {
            p_organization_id: opts.organizationId,
            p_devices: [...opts.internalIds],
            p_tags: [...opts.tags],
            p_from: opts.from,
            p_to: opts.to,
            p_tz: opts.timezone
        });
        return (res?.rows as DailyConsumptionRow[]) ?? [];
    }

    /** Distinct stored measurement points for a device set — the wizard's history source. */
    async listMeasurementPointHistory(
        internalIds: readonly number[]
    ): Promise<MeasurementPointHistoryRow[]> {
        if (internalIds.length === 0) return [];
        const res = await this.#deps.callDb(
            'device_em.fn_list_measurement_points',
            {p_devices: [...internalIds]}
        );
        return (res?.rows as MeasurementPointHistoryRow[]) ?? [];
    }

    /** Per-(device, channel) energy totals over the window, for PV meter refs. */
    async queryChannelEnergyTotals(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
    }): Promise<
        Array<{
            device: number;
            channel: number | null;
            tag: string;
            totalWh: number;
        }>
    > {
        if (opts.internalIds.length === 0 || opts.tags.length === 0) return [];
        const res = await this.#deps.callDb(
            'device_em.fn_report_channel_energy_totals',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to,
                p_tags: [...opts.tags]
            }
        );
        const rows =
            (res?.rows as Array<{
                device: number;
                channel: number | null;
                tag: string;
                total_wh: number | null;
            }>) ?? [];
        return rows.map((r) => ({
            device: r.device,
            channel: r.channel,
            tag: r.tag,
            totalWh: r.total_wh ?? 0
        }));
    }

    /** True peak power (W) over the window — MAX of 15-min maxes. null if no data. */
    async queryPeakPowerW(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
    }): Promise<number | null> {
        if (opts.internalIds.length === 0) return null;
        const res = await this.#deps.callDb('device_em.fn_report_power_peak', {
            p_devices: [...opts.internalIds],
            p_from: opts.from,
            p_to: opts.to
        });
        const row = res?.rows?.[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        const v = Object.values(row)[0];
        return typeof v === 'number' ? v : v == null ? null : Number(v);
    }

    /** Grid frequency over the window (Hz): sample-weighted avg + true min/max. null fields if no data. */
    async queryFrequencyStats(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
    }): Promise<{
        avgHz: number | null;
        minHz: number | null;
        maxHz: number | null;
    }> {
        if (opts.internalIds.length === 0) {
            return {avgHz: null, minHz: null, maxHz: null};
        }
        const res = await this.#deps.callDb(
            'device_em.fn_report_frequency_stats',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to
            }
        );
        const row = res?.rows?.[0] as
            | {
                  avg_hz: number | null;
                  min_hz: number | null;
                  max_hz: number | null;
              }
            | undefined;
        return {
            avgHz: row?.avg_hz ?? null,
            minHz: row?.min_hz ?? null,
            maxHz: row?.max_hz ?? null
        };
    }

    /** Avg and true min/max per tag; tags without data are absent; AC metrics pinned to source */
    async queryMetricStats(opts: {
        internalIds: readonly number[];
        from: Date;
        to: Date;
        tags: readonly string[];
    }): Promise<
        Map<
            string,
            {avg: number | null; min: number | null; max: number | null}
        >
    > {
        const out = new Map<
            string,
            {avg: number | null; min: number | null; max: number | null}
        >();
        if (opts.internalIds.length === 0 || opts.tags.length === 0) return out;
        const res = await this.#deps.callDb(
            'device_em.fn_report_metric_stats',
            {
                p_devices: [...opts.internalIds],
                p_from: opts.from,
                p_to: opts.to,
                p_tags: [...opts.tags],
                p_commodity: 'electricity',
                p_electrical_source: 'ac_mains'
            }
        );
        const rows =
            (res?.rows as
                | Array<{
                      tag: string;
                      avg_val: number | null;
                      min_val: number | null;
                      max_val: number | null;
                  }>
                | undefined) ?? [];
        for (const row of rows) {
            out.set(row.tag, {
                avg: row.avg_val ?? null,
                min: row.min_val ?? null,
                max: row.max_val ?? null
            });
        }
        return out;
    }

    async #callReportStats<T extends EnergyStatsRow>(
        baseFn: string,
        pagedFn: string,
        opts: ReportStatsOpts
    ): Promise<T[]> {
        if (opts.internalIds.length === 0 || opts.tags.length === 0) {
            return [];
        }
        const usePaged = typeof opts.limit === 'number' && opts.limit > 0;
        // Omitted commodity/source returns all (fn NULL default); passed filters; nothing hidden
        const args: Record<string, unknown> = {
            p_devices: [...opts.internalIds],
            p_from: opts.from,
            p_to: opts.to,
            p_tags: [...opts.tags],
            p_bucket: opts.bucket,
            p_per_device: opts.perDevice
        };
        if (opts.commodity !== undefined) args.p_commodity = opts.commodity;
        if (opts.timezone && bucketUsesRollup(opts.bucket)) {
            args.p_timezone = opts.timezone;
            args.p_limit = usePaged ? opts.limit : null;
            args.p_offset = usePaged ? (opts.offset ?? 0) : 0;
        }
        if (opts.electricalSource !== undefined)
            args.p_electrical_source = opts.electricalSource;
        if (usePaged) {
            args.p_limit = opts.limit;
            args.p_offset = opts.offset ?? 0;
        }
        const res = await this.#deps.callDb(usePaged ? pagedFn : baseFn, args);
        return (res?.rows as T[]) ?? [];
    }

    // Waits only for ready work; held or abandoned work never finishes alone.
    async waitForRollup(
        internalIds: readonly number[],
        from: Date,
        to: Date
    ): Promise<RollupBacklogInScope> {
        const config = this.#rollupReadConfig;
        const none: RollupBacklogInScope = {
            ready: 0,
            scheduled: 0,
            held: {},
            abandoned: {}
        };
        if (!config || internalIds.length === 0) return none;
        const deadline = this.#rollupReadScheduler.now() + config.waitMs;
        let observed = false;
        while (true) {
            const backlog = await this.queryRollupBacklogInScope(
                internalIds,
                from,
                to
            );
            if (backlog.ready <= 0 || hasBlockedRollup(backlog)) return backlog;
            if (!observed) {
                incrementCounter(METRIC.emReportWaitingForRollup);
                observed = true;
            }
            if (this.#rollupReadScheduler.now() >= deadline) {
                incrementCounter(METRIC.emReportRollupTimeout);
                throw new Error(
                    `energy report is waiting for ${backlog.ready} rollup buckets`
                );
            }
            await this.#rollupReadScheduler.sleep(config.pollMs);
        }
    }

    /** Wrap device.fn_resolve_scope — scope kind+id → shellyID list. */
    async resolveScopeShellyIDs(opts: {
        orgId: string;
        scopeKind: 'group' | 'location' | 'tag' | 'fleet';
        scopeId: number | null;
    }): Promise<string[]> {
        const res = await this.#deps.callDb('device.fn_resolve_scope', {
            p_org_id: opts.orgId,
            p_scope_kind: opts.scopeKind,
            p_scope_id: opts.scopeId
        });
        const rows = (res?.rows ?? []) as Array<{shelly_id?: string | null}>;
        return rows
            .map((r) => r.shelly_id)
            .filter((s): s is string => typeof s === 'string');
    }

    /** Test/ops hook — invalidate all cached id resolutions. */
    invalidate(): void {
        this.#deviceIdCache.clear();
        this.#joinDateCache.clear();
    }

    #storeJoinDate(
        internalId: number,
        found: boolean,
        joinedAt: Date | null,
        now: number
    ): void {
        if (this.#joinDateCache.size >= this.#cacheConfig.idMapMaxEntries) {
            // FIFO eviction: Map iterates in insertion order, so the first key is the oldest
            const firstKey = this.#joinDateCache.keys().next().value;
            if (firstKey !== undefined) this.#joinDateCache.delete(firstKey);
        }
        this.#joinDateCache.set(internalId, {
            found,
            joinedAt,
            expiresAt: now + this.#cacheConfig.idMapTtlMs
        });
    }

    /** Current cache population — for observability hooks. */
    cacheSize(): number {
        return this.#deviceIdCache.size;
    }

    #storeCacheEntry(
        key: string,
        resolved: {
            readonly internalIds: readonly number[];
            readonly idMap: Readonly<Record<number, string>>;
        },
        now: number
    ): void {
        if (this.#deviceIdCache.size >= this.#cacheConfig.idMapMaxEntries) {
            // FIFO eviction (first key is oldest); LRU not worth it with a 60s TTL and 5000 cap
            const firstKey = this.#deviceIdCache.keys().next().value;
            if (firstKey !== undefined) this.#deviceIdCache.delete(firstKey);
        }
        this.#deviceIdCache.set(key, {
            internalIds: resolved.internalIds,
            idMap: resolved.idMap,
            expiresAt: now + this.#cacheConfig.idMapTtlMs
        });
    }
}

/** Production-wired repositories, built lazily so heavy imports stay out of unit tests */
export function defaultEnergyRepository(): Promise<EnergyRepository> {
    return energyRepositoryFor('default');
}

/** For background report jobs: every read gets the export statement timeout, not the interactive one. */
export function reportJobEnergyRepository(): Promise<EnergyRepository> {
    return energyRepositoryFor('reportJob');
}

function energyRepositoryFor(
    kind: EnergyRepositoryKind
): Promise<EnergyRepository> {
    const built = energyRepositoryOf(kind);
    if (built) return built;
    const created = buildEnergyRepository(kind === 'reportJob');
    setEnergyRepository(kind, created);
    return created;
}

/** The caller every report job read goes through: report sort memory and the export statement timeout. */
export async function reportJobDbCaller(): Promise<DbCaller> {
    const pg = await import(
        '../../../../platform/database/PostgresProvider.js'
    );
    const pgTx = await import(
        '../../../../platform/database/services/databasePostgresTxEntry.service.js'
    );
    const cfg = await import('../../../../platform/config/index.js');
    return reportMemoryDbCaller(
        pgTx.withPostgresTransaction,
        pg.callMethod,
        cfg.tuning.report.queryWorkMemMb,
        pg.exportStatementTimeoutMs()
    );
}

async function buildEnergyRepository(
    reportJob: boolean
): Promise<EnergyRepository> {
    const pg = await import(
        '../../../../platform/database/PostgresProvider.js'
    );
    const dc = await import(
        '../../../devices/application/services/DeviceCollector.js'
    );
    const cfg = await import('../../../../platform/config/index.js');
    const t = cfg.tuning;
    // Report sort memory per read is sized for a few jobs, not every concurrent dashboard read.
    const callDb = reportJob
        ? await reportJobDbCaller()
        : (pg.callMethod as DbCaller);
    return new EnergyRepository({
        resolveDeviceIds: pg.resolveDeviceIds,
        groupDevices: async (groupId, organizationId) => {
            const rows = await pg.listGroupDeviceMemberships(organizationId, [
                groupId
            ]);
            return rows.map((r) => r.subject_id);
        },
        fleetDevices: () =>
            dc.getAll().map((d) => ({
                id: d.id,
                shellyID: d.shellyID as string
            })),
        callDb,
        cacheConfig: {
            idMapTtlMs: t.energy.idMapCacheTtlMs,
            idMapMaxEntries: t.energy.idMapCacheMax
        },
        rollupReadConfig: {
            waitMs: t.energy.rollupReportWaitMs,
            pollMs: t.energy.rollupReportPollMs
        }
    });
}

export async function invalidateDefaultEnergyRepository(): Promise<void> {
    for (const kind of ['default', 'reportJob'] as const) {
        const instance = energyRepositoryOf(kind);
        if (instance) (await instance).invalidate();
    }
}
