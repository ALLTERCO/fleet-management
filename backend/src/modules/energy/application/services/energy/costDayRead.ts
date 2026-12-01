// Prices from stored days where exact, the live path for the rest, with one shared fold

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {callMethod} from '@platform/database/PostgresProvider';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {EnergyQuerySteps} from '@platform/observability/services/energyQueryMetrics';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {METRIC} from '../../types/energyMetrics.types';
import {costDayIdentity, costDayZone} from '../../utils/energyCostDay.util';
import {
    HORIZON_MARGIN_MS,
    HOUR_MS,
    parseStore,
    sameOutcome,
    selectStored,
    settle,
    storeCanPrice
} from '../../utils/energyCostDayRead.util';
import {
    pricingFoldContext,
    pricingJoinScope,
    pricingPoints
} from '../../utils/energyQueryPricing.util';
import {closedBeforeMs} from '../energyRevision';
import {
    assertQuantityCoverage,
    buildEnergyCostRows
} from '../ports/reportPricing.slot';
import {reportTimezoneFor} from '../ports/reportSettings.slot';
import {lastLocalMidnight, nextLocalMidnight} from './costDay';
import {PricingFold} from './pricingFold';
import {buildPricingPlans, QueryPricing} from './queryPricing';

import type {
    EnergyQueryParams,
    EnergyQueryPricingSummary
} from '@contracts/energy';
import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {
    CostDayReadDeps,
    CostDayReadMode,
    CostDayStoreRow
} from '../../types/energyCostDayRead.types';
import type {Settled} from '../../types/energyCostDayReadEnergy.types';
import type {PricingGroup} from '../../types/energyPricingFold.types';
import type {
    EnergyPricingScope,
    EnergyPricingSender,
    EnergyQueryPricingDeps,
    PricingSetup
} from '../../types/energyQueryPricing.types';
import type {Energy15minByChannelRow} from '../../types/energyRepository.types';

/** Why a call priced live, a bounded label of fm_energy_cost_day_read_total. */
type CostDayLiveReason =
    | 'ineligible'
    | 'horizon'
    | 'identity'
    | 'empty'
    | 'edge'
    | 'skipped';

export function defaultCostDayReadDeps(): CostDayReadDeps {
    return {
        mode: tuning.energy.costDayRead,
        readStore: async (internalIds, from, to) => {
            const result = await callMethod(
                'device_em.fn_energy_cost_day_read',
                {
                    p_devices: [...internalIds],
                    p_from: from,
                    p_to: to
                }
            );
            return (result?.rows ?? []) as CostDayStoreRow[];
        },
        organizationZone: (organizationId) =>
            reportTimezoneFor(organizationId, undefined)
    };
}

type PricingRepo = Pick<
    EnergyRepository,
    'queryEnergy15minByChannel' | 'resolveDeviceJoinDates'
>;

/** With the store on, an eligible call inside the stored horizon prices from stored days and needs no 15-minute rows read for it. */
export function storePricesCall(
    params: EnergyQueryParams,
    deps: EnergyQueryPricingDeps,
    mode: CostDayReadMode = tuning.energy.costDayRead,
    nowMs = Date.now()
): boolean {
    const horizonFrom =
        nowMs -
        tuning.energy.costDayHorizonDays * 24 * HOUR_MS +
        HORIZON_MARGIN_MS;
    const from = Date.parse(params.from);
    // Under two days a window has no whole stored day inside, so the store prices it live anyway.
    return (
        mode === 'on' &&
        storeCanPrice(params, deps) &&
        from >= horizonFrom &&
        Date.parse(params.to) - from >= 48 * HOUR_MS
    );
}

interface StoredRequest {
    params: EnergyQueryParams;
    sender: EnergyPricingSender;
    repo: PricingRepo;
    scope: EnergyPricingScope;
    deps: EnergyQueryPricingDeps;
    costDay: CostDayReadDeps;
    /** The live pricing engine; the store reuses its setup and per-row loop. */
    pricing: Pick<QueryPricing, 'preparePricing' | 'buildPricingGroups'>;
    fold: Pick<PricingFold, 'foldPricingGroups'>;
}

async function priceFromStore(
    request: StoredRequest,
    setup: PricingSetup,
    steps: EnergyQuerySteps
): Promise<{summary: EnergyQueryPricingSummary} | {live: CostDayLiveReason}> {
    const {repo, scope, deps, costDay} = request;
    if (scope.internalIds.length === 0) return {live: 'empty'};
    const from = setup.from.getTime();
    const to = setup.to.getTime();
    const readDone = steps.start('read');
    const store = parseStore(
        await costDay.readStore(scope.internalIds, setup.from, setup.to)
    );
    readDone();
    if (
        store.storedFrom === null ||
        store.completeTo === null ||
        from < store.storedFrom + HORIZON_MARGIN_MS
    ) {
        return {live: 'horizon'};
    }
    if (store.mixed) return {live: 'identity'};
    // Custom devices always read live: their rows depend on the scope.
    const custom = new Set(
        scope.internalIds.filter((id) => scope.idMap[id]?.startsWith('vdev_'))
    );
    const sums = store.sums.filter((sum) => !custom.has(sum.device));
    if (sums.length === 0) return {live: 'empty'};
    const completeTo = store.completeTo;
    const start = Math.max(from, store.storedFrom);
    // Each zone's stored days cover [first midnight, end): the rest of the window reads live.
    const bounds = new Map<string, {start: number; end: number}>();
    for (const zone of new Set([...store.zones, ...sums.map((s) => s.zone)])) {
        bounds.set(zone, {
            start: nextLocalMidnight(start, zone),
            end: completeTo <= to ? completeTo : lastLocalMidnight(to, zone)
        });
    }
    const headTo = Math.max(...[...bounds.values()].map((b) => b.start));
    const tailFrom = Math.min(...[...bounds.values()].map((b) => b.end));
    if (tailFrom <= headTo) return {live: 'edge'};

    const liveDevices = new Set([...store.liveDevices, ...custom]);
    for (const key of store.liveChannels) {
        liveDevices.add(Number(key.split('|')[0]));
    }
    const readRows = async (
        ids: readonly number[],
        a: number,
        b: number
    ): Promise<Energy15minByChannelRow[]> =>
        ids.length === 0 || b <= a
            ? []
            : repo.queryEnergy15minByChannel({
                  internalIds: [...ids],
                  from: new Date(a),
                  to: new Date(b),
                  tags: ['total_act_energy', 'total_act_ret_energy'],
                  commodity: 'electricity',
                  electricalSource: 'ac_mains'
              });
    const liveReadDone = steps.start('read');
    const middleIds = scope.internalIds.filter((id) => liveDevices.has(id));
    const raw = (
        await Promise.all([
            readRows(scope.internalIds, from, headTo),
            readRows(middleIds, headTo, tailFrom),
            readRows(scope.internalIds, tailFrom, to)
        ])
    ).flat();
    liveReadDone();
    const sumOf = new Map(sums.map((sum) => [sum.key, sum]));
    // A channel with stored days reads live only outside them; any other row is all live.
    const liveRows = raw.filter((row) => {
        const sum = sumOf.get(`${row.device}|${row.channel}`);
        if (!sum) return true;
        const zone = bounds.get(sum.zone);
        if (!zone) throw new Error(`no stored bounds for zone ${sum.zone}`);
        const at = new Date(row.bucket).getTime();
        return at < zone.start || at >= zone.end;
    });
    await assertQuantityCoverage(
        [
            ...liveRows,
            ...sums.map((sum) => ({bucket: sum.firstBucket.toISOString()}))
        ],
        setup.from,
        setup.quantityMetric,
        pricingJoinScope(repo, scope)
    );
    const mergeDone = steps.start('merge');
    const rows = buildEnergyCostRows(liveRows, setup.quantityMetric);
    mergeDone();
    const plans = await buildPricingPlans(setup, {
        repo,
        scope,
        rows,
        points: pricingPoints(setup, [...rows, ...sums]),
        selectedPoints: (r) => [...r],
        steps
    });
    let organizationZone: string | undefined;
    const storedGroups: PricingGroup[] = [];
    for (const sum of sums) {
        const selected = selectStored(plans, sum);
        if (!selected) return {live: 'identity'};
        const importTariff = selected.imported.tariff;
        const exportTariff = selected.exported.tariff;
        if (!importTariff && !exportTariff && organizationZone === undefined) {
            organizationZone = await costDay.organizationZone(setup.orgId);
        }
        const zone = costDayZone(
            importTariff,
            exportTariff,
            organizationZone ?? ''
        );
        if (
            zone !== sum.zone ||
            !costDayIdentity(importTariff, exportTariff, zone).equals(
                sum.identity
            )
        ) {
            return {live: 'identity'};
        }
        storedGroups.push({
            importTariff,
            importSource: selected.imported.source,
            exportTariff,
            exportSource: selected.exported.source,
            ...sum.group
        });
    }
    const built = await request.pricing.buildPricingGroups(setup, plans, rows, {
        deps,
        steps
    });
    return {
        summary: request.fold.foldPricingGroups(
            [...built.groups.values(), ...storedGroups],
            pricingFoldContext(setup, plans, built)
        )
    };
}

/** What CostDayRead offers its takers. */
interface CostDayReadContract
    extends Pick<CostDayRead, 'priceEnergyQueryFromStore'> {}

@Injectable()
export class CostDayRead implements CostDayReadContract {
    private readonly logger = getLogger('energy-cost-day');

    public constructor(
        private readonly queryPricing: QueryPricing,
        private readonly fold: PricingFold,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    /** Energy.Query pricing; the stored days serve the calls they price exactly, behind FM_ENERGY_COST_DAY_READ. */
    public async priceEnergyQueryFromStore(
        params: EnergyQueryParams,
        sender: EnergyPricingSender,
        repo: PricingRepo,
        scope: EnergyPricingScope,
        deps: EnergyQueryPricingDeps = {},
        costDay: CostDayReadDeps = defaultCostDayReadDeps()
    ): Promise<EnergyQueryPricingSummary> {
        const pricing = this.queryPricing;
        const priceLive = (d: EnergyQueryPricingDeps) =>
            pricing.calculateEnergyQueryPricing(params, sender, repo, scope, d);
        if (costDay.mode === 'off') {
            return priceLive(deps);
        }
        if (!storeCanPrice(params, deps)) {
            CostDayRead.countRead('live', 'ineligible');
            return priceLive(deps);
        }
        const request = {
            params,
            sender,
            repo,
            scope,
            deps,
            costDay,
            pricing,
            fold: this.fold
        };
        if (costDay.mode === 'on') {
            return CostDayRead.withSteps(deps, async (steps) => {
                const stored = await CostDayRead.storedOrLive(request, steps);
                if ('summary' in stored) return stored.summary;
                return priceLive({
                    ...deps,
                    steps
                });
            });
        }
        const live = await settle(priceLive(deps));
        await this.shadowCompare(request, live);
        if (live.ok) return live.value;
        throw live.error;
    }

    // Shadow mode: runs the stored path beside the live answer and counts any difference.
    private async shadowCompare(
        request: Parameters<typeof CostDayRead.storedOrLive>[0],
        live: Settled<EnergyQueryPricingSummary>
    ): Promise<void> {
        const {params, sender} = request;
        // A window still taking new minutes would differ between the two runs.
        if (Date.parse(params.to) > closedBeforeMs(Date.now())) {
            CostDayRead.countRead('live', 'skipped');
        } else {
            // Its own steps: the live answer's step times stay the ones recorded.
            const stored = await settle(
                CostDayRead.storedOrLive(request, new EnergyQuerySteps())
            );
            // A store that sends the call live answers with the live result itself.
            const outcome: Settled<EnergyQueryPricingSummary> | null =
                !stored.ok
                    ? stored
                    : 'summary' in stored.value
                      ? {ok: true, value: stored.value.summary}
                      : null;
            if (outcome && !sameOutcome(live, outcome)) {
                this.observabilityRecorder.incrementCounter(
                    METRIC.energyCostDayMismatchTotal
                );
                this.logger.warn(
                    'stored and live pricing differ for organization %s, %s to %s',
                    sender.getOrganizationId(),
                    params.from,
                    params.to
                );
            }
        }
    }

    // The stored answer, or why the call must price live; the read counter notes which.
    private static async storedOrLive(
        request: StoredRequest,
        steps: EnergyQuerySteps
    ): Promise<
        {summary: EnergyQueryPricingSummary} | {live: CostDayLiveReason}
    > {
        const {params, sender, scope, deps} = request;
        const setup = await request.pricing.preparePricing(
            params,
            sender,
            scope,
            deps,
            steps
        );
        const stored = await priceFromStore(request, setup, steps);
        if ('summary' in stored) CostDayRead.countRead('stored', 'stored');
        else CostDayRead.countRead('live', stored.live);
        return stored;
    }

    private static countRead(path: 'stored' | 'live', reason: string): void {
        incrementLabeledCounter('energy_cost_day_read_total', {
            path,
            reason
        });
    }

    private static async withSteps<T>(
        deps: EnergyQueryPricingDeps,
        work: (steps: EnergyQuerySteps) => Promise<T>
    ): Promise<T> {
        const steps = deps.steps ?? new EnergyQuerySteps();
        try {
            return await work(steps);
        } finally {
            if (!deps.steps) steps.record();
        }
    }
}
