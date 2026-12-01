import {isDeepStrictEqual} from 'node:util';

import {isRefusal} from './energyQueryPricing.util';

import type {
    EnergyQueryParams,
    EnergyQueryPricingSummary
} from '@contracts/energy';
import type {CostDayStoreRow} from '../types/energyCostDayRead.types';
import type {
    Settled,
    StoredSum,
    StoreRead
} from '../types/energyCostDayReadEnergy.types';
import type {
    EnergyQueryPricingDeps,
    PricingPlans
} from '../types/energyQueryPricing.types';

export const HOUR_MS = 3_600_000;

// A channel's first stored day can start up to a day and its zone offset after the horizon.
export const HORIZON_MARGIN_MS = 27 * HOUR_MS;

/** Only these calls price exactly from the store; everything else keeps the live path. */
export function storeCanPrice(
    params: EnergyQueryParams,
    deps: EnergyQueryPricingDeps
): boolean {
    return (
        params.commodity === 'electricity' &&
        params.electricalSource === 'ac_mains' &&
        params.pricing !== undefined &&
        params.pricing.tariffId === undefined &&
        params.pricing.exportTariffId === undefined &&
        deps.measuredRows === undefined &&
        deps.includePoint === undefined &&
        deps.readMeteredZeroRows === undefined &&
        deps.allowPartialQuantityCoverage !== true &&
        deps.captureQuantityCoverage === undefined &&
        deps.captureDeviceUsage === undefined &&
        deps.captureBucketUsage === undefined &&
        deps.captureBandUsage === undefined &&
        deps.captureChannelWindows === undefined &&
        deps.captureAvoidedImportCost === undefined &&
        deps.generationPoints === undefined
    );
}

// A point that does not resolve cannot be matched to its stored days
export function selectStored(plans: PricingPlans, sum: StoredSum) {
    try {
        return {
            imported: plans.plan.select(sum.device, sum.channel),
            exported: plans.exportPlan.select(sum.device, sum.channel)
        };
    } catch (err) {
        if (!isRefusal(err)) throw err;
        return null;
    }
}

export function parseStore(rows: readonly CostDayStoreRow[]): StoreRead {
    const read: StoreRead = {
        storedFrom: null,
        completeTo: null,
        liveDevices: new Set(),
        liveChannels: new Set(),
        zones: new Set(),
        mixed: false,
        sums: []
    };
    for (const row of rows) {
        if (row.kind === 'bounds') {
            read.storedFrom = row.stored_from?.getTime() ?? null;
            read.completeTo = row.complete_to?.getTime() ?? null;
        } else if (row.kind === 'live_device' && row.device !== null) {
            read.liveDevices.add(row.device);
        } else if (row.kind === 'live_channel') {
            read.liveChannels.add(`${row.device}|${row.channel}`);
        } else if (row.kind === 'zone' && row.zone) {
            read.zones.add(row.zone);
        } else if (row.kind === 'mixed') {
            read.mixed = true;
        } else if (row.kind === 'sum') {
            read.sums.push(storedSum(row));
        }
    }
    return read;
}

function storedSum(row: CostDayStoreRow): StoredSum {
    if (
        row.device === null ||
        row.channel === null ||
        row.zone === null ||
        row.identity === null ||
        row.first_bucket === null
    ) {
        throw new Error('a stored cost sum is missing its key');
    }
    const big = (value: string | null) => BigInt(value ?? '0');
    return {
        key: `${row.device}|${row.channel}`,
        device: row.device,
        channel: row.channel,
        zone: row.zone,
        identity: row.identity,
        firstBucket: row.first_bucket,
        group: {
            rows: Number(row.bucket_rows ?? 0),
            returnedRows: Number(row.returned_rows ?? 0),
            estimatedRows: 0,
            consumption: big(row.consumption),
            returned: big(row.returned),
            cost: big(row.cost),
            dayCost: big(row.day_cost),
            nightCost: big(row.night_cost),
            estimated: 0n,
            exportCredit: big(row.export_credit)
        }
    };
}

export async function settle<T>(work: Promise<T>): Promise<Settled<T>> {
    try {
        return {ok: true, value: await work};
    } catch (error) {
        return {ok: false, error};
    }
}

// Same summary, or the same refusal code: the shadow check's one rule.
export function sameOutcome(
    live: Settled<EnergyQueryPricingSummary>,
    stored: Settled<EnergyQueryPricingSummary>
): boolean {
    if (live.ok && stored.ok)
        return isDeepStrictEqual(live.value, stored.value);
    if (!live.ok && !stored.ok) {
        return (
            isRefusal(live.error) &&
            isRefusal(stored.error) &&
            live.error.code === stored.error.code
        );
    }
    return false;
}
