// One run: step threshold back a block, read new blocks and logged days in one snapshot

import {Injectable} from '@nestjs/common';
import {EnergyQuerySteps} from '@platform/observability/services/energyQueryMetrics';
import {getLogger} from '@platform/shared/services/logging/logger';

import {costDayZone} from '../../utils/energyCostDay.util';
import {
    BACKFILL_SLICE_MS,
    byBucketDeviceChannelTag,
    currentKey,
    DAY_MS,
    ELECTRICITY,
    ENERGY_TAGS,
    groupBy,
    keepLoggedDay,
    NO_BLOCK_HISTORY,
    orgErrorKey,
    pricedSlice,
    readWatermark,
    sqlState,
    staleChannels,
    utcDayStart
} from '../../utils/energyCostDayJob.util';
import {isRefusal, pricingPoints} from '../../utils/energyQueryPricing.util';
import {closedBeforeMs} from '../energyRevision';
import {buildEnergyCostRows} from '../ports/reportPricing.slot';
import {localDayAt, localDays} from './costDay';
import {buildPricingPlans, QueryPricing} from './queryPricing';

import type {
    BucketRow,
    JobDevice,
    JobInput,
    LogPair,
    Rebuild,
    RowKey,
    SliceMeta,
    StaleChannel,
    Watermark
} from '../../types/energyCostDayJob.types';
import type {
    CostDayJobDeps,
    CostDaySlice,
    SnapshotQuery
} from '../../types/energyCostDayJobService.types';
import type {
    PricingPlans,
    PricingSetup
} from '../../types/energyQueryPricing.types';
import type {Energy15minByChannelRow} from '../../types/energyRepository.types';

const SLOT_MS = 900_000;
// Writers queue behind the waiting move, so it gives up fast; the run retries next minute.
const LOCK_TIMEOUT_MS = 250;
// Logged device-days rebuilt per run, taken in turn per organization.
const LOG_BATCH = 300;
const INPUT_DEVICE_BATCH = 250;
const INPUT_DEVICE_HOURS = 300;
const LOCK_NOT_AVAILABLE = '55P03';

interface CostDayRun {
    committed: boolean;
    /** The threshold could not move: writers held the lock past the timeout, so the run stored up to the old one. */
    lockTimeout: boolean;
    completeToMs: number | null;
    rowsWritten: number;
    daysLogged: number;
    logRows: number;
    /** Organizations that failed to price; their rows were stored as live-only. */
    orgErrors: number;
}

/** The threshold and the stored end trail the close edge by one block, so closing blocks are not logged as late writes. */
export function storedEdgeMs(nowMs: number): number {
    return closedBeforeMs(nowMs - SLOT_MS);
}

/** The live pricing steps the job reuses: one setup per organization and the per-row loop. */
type CostDayPricing = Pick<
    QueryPricing,
    'preparePricing' | 'buildPricingGroups'
>;

/** What the stored billing-day cost job offers: one run that reads, prices and commits once. */
interface CostDayJob {
    runCostDayJob(nowMs: number, deps: CostDayJobDeps): Promise<CostDayRun>;
}

/** The stored billing-day cost job: one run reads, prices and commits once. */
@Injectable()
export class CostDayJobService implements CostDayJob {
    private readonly logger = getLogger('energy-cost-day');

    public constructor(private readonly queryPricing: QueryPricing) {}

    public async runCostDayJob(
        nowMs: number,
        deps: CostDayJobDeps
    ): Promise<CostDayRun> {
        const horizonFrom = utcDayStart(nowMs) - deps.horizonDays * DAY_MS;
        let mark = await readWatermark(deps);
        if (mark.stored_from === null) {
            await deps.callDb('device_em.fn_energy_cost_start', {
                p_stored_from: new Date(horizonFrom)
            });
            mark = await readWatermark(deps);
        }
        let edge = storedEdgeMs(nowMs);
        let moved = mark.threshold === null || mark.threshold.getTime() < edge;
        let lockTimeout = false;
        if (moved) {
            try {
                await deps.callDb('device_em.fn_energy_cost_move_threshold', {
                    p_threshold: new Date(edge),
                    p_lock_timeout_ms: LOCK_TIMEOUT_MS
                });
            } catch (err) {
                if (sqlState(err) !== LOCK_NOT_AVAILABLE || !mark.threshold) {
                    throw err;
                }
                // Logged days and price changes need no new threshold: store up to the old one.
                edge = mark.threshold.getTime();
                moved = false;
                lockTimeout = true;
            }
        }
        const input = await deps.transaction((query) =>
            this.readJobInput(query, {
                nowMs,
                edge,
                horizonFrom,
                staleScan: moved
            })
        );
        const priced = await this.priceJobInput(input, deps);
        const result = await deps.callDb('device_em.fn_energy_cost_commit', {
            p_version: input.mark.version,
            p_complete_to: new Date(input.target),
            p_stored_from: new Date(horizonFrom),
            p_rebuilt: JSON.stringify(
                input.logs.map((pair) => ({device: pair.device, day: pair.day}))
            ),
            p_slices: JSON.stringify(priced.slices),
            p_stale: JSON.stringify(priced.stale),
            p_log_ids: input.logs.flatMap((pair) => pair.ids),
            p_price_log_ids: input.priceLogIds
        });
        const row = (result?.rows?.[0] ?? {}) as {
            committed?: boolean;
            rows_written?: number;
            days_logged?: number;
        };
        const committed = row.committed === true;
        return {
            committed,
            lockTimeout,
            completeToMs: committed
                ? Math.max(input.target, input.mark.complete_to?.getTime() ?? 0)
                : (input.mark.complete_to?.getTime() ?? null),
            rowsWritten: row.rows_written ?? 0,
            daysLogged: row.days_logged ?? 0,
            logRows: Number(input.mark.log_rows),
            orgErrors: priced.orgErrors
        };
    }

    // One REPEATABLE READ snapshot, taken after the threshold moved: a write it misses is logged.
    private async readJobInput(
        query: SnapshotQuery,
        window: {
            nowMs: number;
            edge: number;
            horizonFrom: number;
            staleScan: boolean;
        }
    ): Promise<JobInput> {
        await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        const [mark] = await query<Watermark>(
            'SELECT * FROM device_em.fn_energy_cost_watermark()'
        );
        const completeTo = Math.max(
            mark.complete_to?.getTime() ?? window.horizonFrom,
            window.horizonFrom
        );
        const target = Math.max(
            completeTo,
            Math.min(window.edge, completeTo + BACKFILL_SLICE_MS)
        );
        const devices = await query<JobDevice>(
            'SELECT * FROM device_em.fn_energy_cost_job_devices()'
        );
        const ids = devices.map((d) => d.device);
        const zones = await query<{zone: string}>(
            `SELECT COALESCE(p.timezone_default, 'UTC') AS zone
           FROM organization.profile p WHERE p.id = ANY($1::varchar[])
         UNION
         SELECT t.timezone AS zone
           FROM organization.tariff t WHERE t.organization_id = ANY($1::varchar[])`,
            [[...new Set(devices.map((d) => d.organization_id))]]
        );
        let freshFrom: Date | null = null;
        try {
            let start = Infinity;
            for (const {zone} of zones) {
                start = Math.min(start, localDayAt(window.nowMs, zone).start);
            }
            if (Number.isFinite(start)) freshFrom = new Date(start);
        } catch (err) {
            this.logger.warn(
                'cost repairs hold nothing, billing zones unresolved',
                {
                    err
                }
            );
        }
        // Open and queued blocks stay live until their projection writes invalidate the stored cost.
        const byChannel = async (
            deviceIds: number[],
            from: number,
            to: number
        ) => {
            const rows: Energy15minByChannelRow[] = [];
            const uniqueIds = [...new Set(deviceIds)].sort((a, b) => a - b);
            for (let i = 0; i < uniqueIds.length; i += INPUT_DEVICE_BATCH) {
                const batch = uniqueIds.slice(i, i + INPUT_DEVICE_BATCH);
                const sliceMs = Math.min(
                    BACKFILL_SLICE_MS,
                    Math.max(1, Math.floor(INPUT_DEVICE_HOURS / batch.length)) *
                        3_600_000
                );
                for (let start = from; start < to; ) {
                    const end = Math.min(
                        to,
                        Math.floor((start + sliceMs) / SLOT_MS) * SLOT_MS
                    );
                    const part = await query<Energy15minByChannelRow>(
                        `SELECT e.bucket, e.device, e.channel, e.tag,
                          CAST(SUM(e.sum_val::NUMERIC) AS DOUBLE PRECISION) AS energy_wh
                     FROM device_em.energy_15min e
                    WHERE e.device = ANY($1::int[])
                      AND e.bucket >= $2 AND e.bucket < $3
                      AND e.tag = ANY($4::varchar[])
                      AND e.commodity = 'electricity'
                      AND e.electrical_source IS NOT DISTINCT FROM 'ac_mains'
                    GROUP BY e.bucket, e.device, e.channel, e.tag
                    ORDER BY e.bucket, e.device, e.channel, e.tag`,
                        [batch, new Date(start), new Date(end), ENERGY_TAGS]
                    );
                    for (const row of part) rows.push(row);
                    start = end;
                }
            }
            return rows.sort(byBucketDeviceChannelTag);
        };
        const newRows = await byChannel(ids, completeTo, target);
        const logs = await query<LogPair>(
            'SELECT * FROM device_em.fn_energy_cost_log_batch($1, $2)',
            [LOG_BATCH, freshFrom]
        );
        const jobIds = new Set(ids);
        // Adjacent logged days of a device share one read; devices with the same run share the query.
        const runs = new Map<
            string,
            {from: number; to: number; devices: number[]}
        >();
        for (const [device, pairs] of groupBy(
            logs.filter((pair) => jobIds.has(pair.device)),
            (pair) => pair.device
        )) {
            const days = pairs
                .map((pair) => Date.parse(`${pair.day}T00:00:00Z`))
                .sort((a, b) => a - b);
            let from = days[0];
            for (let i = 0; i < days.length; i++) {
                if (i + 1 < days.length && days[i + 1] === days[i] + DAY_MS)
                    continue;
                const to = days[i] + DAY_MS;
                const key = `${from}|${to}`;
                const run = runs.get(key) ?? {from, to, devices: []};
                run.devices.push(device);
                runs.set(key, run);
                from = days[i + 1];
            }
        }
        const rebuilds: JobInput['rebuilds'] = [];
        for (const run of runs.values()) {
            rebuilds.push({
                from: run.from,
                to: run.to,
                rows: await byChannel(
                    run.devices,
                    Math.max(window.horizonFrom, run.from - DAY_MS),
                    Math.min(completeTo, run.to + DAY_MS)
                )
            });
        }
        const priceLogs = await query<{id: string}>(
            'SELECT * FROM device_em.fn_energy_cost_price_log_batch()'
        );
        const identities = window.staleScan
            ? await query<{device: number; channel: number; identity: Buffer}>(
                  'SELECT * FROM device_em.fn_energy_cost_identities()'
              )
            : [];
        return {
            mark,
            horizonFrom: window.horizonFrom,
            from: completeTo,
            target,
            devices,
            newRows,
            logs,
            rebuilds,
            priceLogIds: priceLogs.map((p) => p.id),
            identities
        };
    }

    private async priceJobInput(
        input: JobInput,
        deps: CostDayJobDeps
    ): Promise<{
        slices: CostDaySlice[];
        stale: StaleChannel[];
        orgErrors: number;
    }> {
        let orgErrors = 0;
        const slices = new Map<string, CostDaySlice>();
        const stale: StaleChannel[] = [];
        const orgOf = new Map(input.devices.map((d) => [d.device, d]));
        const externalIds = new Map(
            input.devices.map((d) => [d.device, d.external_id])
        );
        const byOrg = new Map<
            string,
            {
                newRows: Energy15minByChannelRow[];
                rebuilds: Rebuild<Energy15minByChannelRow>[];
                identities: JobInput['identities'];
            }
        >();
        const orgWork = (device: number) => {
            const org = orgOf.get(device)?.organization_id;
            if (!org) return null;
            let work = byOrg.get(org);
            if (!work) {
                work = {newRows: [], rebuilds: [], identities: []};
                byOrg.set(org, work);
            }
            return work;
        };
        for (const row of input.newRows) orgWork(row.device)?.newRows.push(row);
        for (const rebuild of input.rebuilds) {
            for (const [device, rows] of groupBy(
                rebuild.rows,
                (r) => r.device
            )) {
                orgWork(device)?.rebuilds.push({
                    from: rebuild.from,
                    to: rebuild.to,
                    rows
                });
            }
        }
        for (const item of input.identities) {
            orgWork(item.device)?.identities.push(item);
        }
        for (const [org, work] of byOrg) {
            let priced: Awaited<ReturnType<typeof priceOrganization>>;
            try {
                priced = await priceOrganization(
                    org,
                    work,
                    input,
                    deps,
                    externalIds,
                    this.queryPricing
                );
            } catch (err) {
                // One organization's failure must not stop the others; its rows read live.
                orgErrors += 1;
                this.logger.warn(
                    'stored billing-day cost could not price organization %s',
                    org,
                    {err}
                );
                // Any zone holds live-only rows; the stale scan rebuilds them once the organization prices.
                const zone = await deps
                    .organizationZone(org)
                    .catch(() => 'UTC');
                priced = {slices: orgErrorSlices(work, zone), stale: []};
            }
            for (const slice of priced.slices) {
                slices.set(
                    `${slice.mode}|${slice.device}|${slice.channel}|${slice.day_start}`,
                    slice
                );
            }
            stale.push(...priced.stale);
        }
        return {slices: [...slices.values()], stale, orgErrors};
    }
}

async function priceOrganization(
    org: string,
    work: {
        newRows: Energy15minByChannelRow[];
        rebuilds: Rebuild<Energy15minByChannelRow>[];
        identities: JobInput['identities'];
    },
    input: JobInput,
    deps: CostDayJobDeps,
    externalIds: ReadonlyMap<number, string>,
    pricing: CostDayPricing
): Promise<{
    slices: CostDaySlice[];
    stale: StaleChannel[];
}> {
    const zone = await deps.organizationZone(org);
    const parts = {
        newRows: buildEnergyCostRows(work.newRows, ELECTRICITY),
        rebuilds: work.rebuilds.map((r) => ({
            from: r.from,
            to: r.to,
            rows: buildEnergyCostRows(r.rows, ELECTRICITY)
        }))
    };
    const rows = [...parts.newRows, ...parts.rebuilds.flatMap((r) => r.rows)];
    let from = input.from;
    let to = input.target;
    for (const row of rows) {
        const at = new Date(row.bucket).getTime();
        if (at < from) from = at;
        if (at + SLOT_MS > to) to = at + SLOT_MS;
    }
    const deviceIds = [
        ...new Set([
            ...rows.map((r) => r.device),
            ...work.identities.map((i) => i.device)
        ])
    ];
    const idMap = Object.fromEntries(
        deviceIds.map((id) => [id, externalIds.get(id) ?? ''])
    );
    const scope = {internalIds: deviceIds, idMap};
    // The job's own timing is its run metric, not an Energy.Query step.
    const steps = new EnergyQuerySteps();
    const setup = await pricing.preparePricing(
        {
            from: new Date(from).toISOString(),
            to: new Date(to).toISOString(),
            tags: ['total_act_energy', 'total_act_ret_energy'],
            commodity: 'electricity',
            electricalSource: 'ac_mains',
            pricing: {}
        },
        {getOrganizationId: () => org, hasCrudPermission: () => true},
        scope,
        {
            allowLongRange: true,
            tariffRepo: deps.tariffRepo,
            liveRepo: deps.liveRepo
        },
        steps
    );
    let plans: PricingPlans;
    try {
        plans = await buildPricingPlans(setup, {
            repo: NO_BLOCK_HISTORY,
            scope,
            rows,
            points: pricingPoints(setup, [...rows, ...work.identities]),
            selectedPoints: (r) => [...r],
            steps
        });
    } catch (err) {
        if (!isRefusal(err)) throw err;
        return {slices: orgErrorSlices(parts, zone), stale: []};
    }
    const ctx = {setup, plans, zone, pricing};
    const slices = [
        ...(await priceRows({...ctx, mode: 'add'}, parts.newRows)),
        ...(
            await Promise.all(
                parts.rebuilds.map(async (r) =>
                    keepLoggedDay(
                        await priceRows({...ctx, mode: 'replace'}, r.rows),
                        r
                    )
                )
            )
        ).flat()
    ].filter((slice) => Date.parse(slice.day_start) >= input.horizonFrom);
    return {slices, stale: staleChannels(work.identities, plans, zone)};
}

/** Slices of priced rows; a channel that fails to price is stored as live-only. */
async function priceRows(
    ctx: {
        setup: PricingSetup;
        plans: PricingPlans;
        zone: string;
        mode: CostDaySlice['mode'];
        pricing: CostDayPricing;
    },
    rows: ReturnType<typeof buildEnergyCostRows>
): Promise<CostDaySlice[]> {
    if (rows.length === 0) return [];
    try {
        return await sliceRows(ctx, rows);
    } catch (err) {
        if (!isRefusal(err)) throw err;
    }
    const out: CostDaySlice[] = [];
    for (const channelRows of groupBy(
        rows,
        (r) => `${r.device}|${r.channel}`
    ).values()) {
        try {
            out.push(...(await sliceRows(ctx, channelRows)));
        } catch (err) {
            if (!isRefusal(err)) throw err;
            const {device, channel} = channelRows[0];
            out.push(
                ...errorSlices(
                    ctx.mode,
                    channelRows,
                    currentKey(ctx.plans, device, channel, ctx.zone) ??
                        orgErrorKey(ctx.zone)
                )
            );
        }
    }
    return out;
}

async function sliceRows(
    ctx: {
        setup: PricingSetup;
        plans: PricingPlans;
        zone: string;
        mode: CostDaySlice['mode'];
        pricing: CostDayPricing;
    },
    rows: ReturnType<typeof buildEnergyCostRows>
): Promise<CostDaySlice[]> {
    const dayAt = localDays();
    const meta = new Map<string, SliceMeta>();
    const built = await ctx.pricing.buildPricingGroups(
        ctx.setup,
        ctx.plans,
        rows,
        {
            deps: {},
            steps: new EnergyQuerySteps(),
            keyOf: (row, tariffs) => {
                const zone = costDayZone(
                    tariffs.importTariff,
                    tariffs.exportTariff,
                    ctx.zone
                );
                const at = new Date(row.bucket).getTime();
                const day = dayAt(at, zone);
                const key = `${row.device}|${row.channel}|${day.start}`;
                const seen = meta.get(key);
                if (seen) seen.firstBucket = Math.min(seen.firstBucket, at);
                else
                    meta.set(key, {
                        device: row.device,
                        channel: row.channel,
                        day,
                        zone,
                        firstBucket: at
                    });
                return key;
            }
        }
    );
    return [...built.groups].map(([key, group]) => {
        const m = meta.get(key);
        if (!m) throw new Error(`no day was noted for ${key}`);
        return pricedSlice(ctx.mode, m, group);
    });
}

function orgErrorSlices(
    work: {
        newRows: readonly BucketRow[];
        rebuilds: ReadonlyArray<Rebuild<BucketRow>>;
    },
    zone: string
): CostDaySlice[] {
    const key = orgErrorKey(zone);
    return [
        ...errorSlices('add', work.newRows, key),
        ...work.rebuilds.flatMap((r) =>
            keepLoggedDay(errorSlices('replace', r.rows, key), r)
        )
    ];
}

/** Live-only rows for days the shared pricing refused; the reader prices them live and fails the same way. */
function errorSlices(
    mode: CostDaySlice['mode'],
    rows: readonly BucketRow[],
    rowKey: RowKey
): CostDaySlice[] {
    const {zone} = rowKey;
    const dayAt = localDays();
    const out = new Map<string, CostDaySlice>();
    for (const row of rows) {
        const at = new Date(row.bucket).getTime();
        const day = dayAt(at, zone);
        const key = `${row.device}|${row.channel}|${day.start}`;
        const seen = out.get(key);
        if (seen) {
            seen.bucket_rows += 1;
            if (at < Date.parse(seen.first_bucket)) {
                seen.first_bucket = new Date(at).toISOString();
            }
            continue;
        }
        out.set(key, {
            mode,
            device: row.device,
            channel: row.channel,
            day_start: new Date(day.start).toISOString(),
            day_end: new Date(day.end).toISOString(),
            zone,
            state: 1,
            import_tariff_id: rowKey.importTariffId,
            export_tariff_id: rowKey.exportTariffId,
            identity: rowKey.identity.toString('hex'),
            first_bucket: new Date(at).toISOString(),
            bucket_rows: 1,
            returned_rows: 0,
            consumption: '0',
            returned: '0',
            cost: '0',
            day_cost: '0',
            night_cost: '0',
            export_credit: '0'
        });
    }
    return [...out.values()];
}
