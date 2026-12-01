import {
    costDayErrorIdentity,
    costDayIdentity,
    costDayZone
} from './energyCostDay.util';
import {isRefusal} from './energyQueryPricing.util';
import {
    quantityMetric,
    tagsForQuantityMetric
} from './report/tariffQuantity.utils';

import type {TariffSpec} from '@contracts/tariff';
import type {
    JobInput,
    RowKey,
    SliceMeta,
    StaleChannel,
    Watermark
} from '../types/energyCostDayJob.types';
import type {
    CostDayJobDeps,
    CostDaySlice
} from '../types/energyCostDayJobService.types';
import type {PricingGroup} from '../types/energyPricingFold.types';
import type {PricingPlans} from '../types/energyQueryPricing.types';
import type {Energy15minByChannelRow} from '../types/energyRepository.types';

export const DAY_MS = 86_400_000;

// A catch-up run reads at most this much of every device, so it never holds one huge read.
export const BACKFILL_SLICE_MS = 6 * 3_600_000;

export const ELECTRICITY = electricityMetric();

export const ENERGY_TAGS = tagsForQuantityMetric(ELECTRICITY);

function electricityMetric() {
    const metric = quantityMetric('electricity', 'kWh');
    if (!metric) throw new Error('the electricity/kWh quantity is missing');
    return metric;
}

/** Order of the energy read: bucket, device, channel (null last), tag. */
export function byBucketDeviceChannelTag(
    a: Energy15minByChannelRow,
    b: Energy15minByChannelRow
): number {
    return (
        new Date(a.bucket).getTime() - new Date(b.bucket).getTime() ||
        a.device - b.device ||
        (a.channel === b.channel
            ? 0
            : a.channel === null
              ? 1
              : b.channel === null
                ? -1
                : a.channel - b.channel) ||
        (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0)
    );
}

export async function readWatermark(deps: CostDayJobDeps): Promise<Watermark> {
    const result = await deps.callDb('device_em.fn_energy_cost_watermark', {});
    const mark = result?.rows?.[0] as Watermark | undefined;
    if (!mark) throw new Error('device_em.energy_cost_watermark has no row');
    return mark;
}

// Block tariffs are stored live-only, so their period history is not read.
export const NO_BLOCK_HISTORY = {
    queryEnergy15minByChannel: async () => [] as Energy15minByChannelRow[]
};

export function pricedSlice(
    mode: CostDaySlice['mode'],
    m: SliceMeta,
    g: PricingGroup
): CostDaySlice {
    const liveOnly = g.importTariff?.kind === 'block' || g.estimatedRows > 0;
    return {
        mode,
        device: m.device,
        channel: m.channel,
        day_start: new Date(m.day.start).toISOString(),
        day_end: new Date(m.day.end).toISOString(),
        zone: m.zone,
        state: liveOnly ? 1 : 0,
        import_tariff_id: tariffId(g.importTariff),
        export_tariff_id: tariffId(g.exportTariff),
        identity: costDayIdentity(
            g.importTariff,
            g.exportTariff,
            m.zone
        ).toString('hex'),
        first_bucket: new Date(m.firstBucket).toISOString(),
        bucket_rows: g.rows,
        returned_rows: g.returnedRows,
        consumption: g.consumption.toString(),
        returned: g.returned.toString(),
        cost: g.cost.toString(),
        day_cost: g.dayCost.toString(),
        night_cost: g.nightCost.toString(),
        export_credit: g.exportCredit.toString()
    };
}

function tariffId(tariff: TariffSpec | null): number | null {
    return typeof tariff?.id === 'number' ? tariff.id : null;
}

/** Only when the whole organization fails; it never matches a priced row, so the stale scan rebuilds it. */
export function orgErrorKey(zone: string): RowKey {
    return {
        zone,
        identity: costDayErrorIdentity(zone),
        importTariffId: null,
        exportTariffId: null
    };
}

// Logged UTC days rebuild the local days that overlap them; the rest of the read only gave them context.
export function keepLoggedDay(
    slices: CostDaySlice[],
    days: {from: number; to: number}
): CostDaySlice[] {
    return slices.filter(
        (slice) =>
            Date.parse(slice.day_start) < days.to &&
            Date.parse(slice.day_end) > days.from
    );
}

/** Stored channels whose tariffs or zone differ from what prices them now */
export function staleChannels(
    identities: JobInput['identities'],
    plans: PricingPlans,
    organizationZone: string
): StaleChannel[] {
    const stale: StaleChannel[] = [];
    for (const item of identities) {
        const current = currentKey(
            plans,
            item.device,
            item.channel,
            organizationZone
        );
        if (current && !current.identity.equals(item.identity)) {
            stale.push({
                device: item.device,
                channel: item.channel,
                identity: item.identity.toString('hex')
            });
        }
    }
    return stale;
}

/** The tariffs and zone that price a channel now; null when its point does not resolve */
export function currentKey(
    plans: PricingPlans,
    device: number,
    channel: number,
    organizationZone: string
): RowKey | null {
    try {
        const imported = plans.plan.select(device, channel).tariff;
        const exported = plans.exportPlan.select(device, channel).tariff;
        const zone = costDayZone(imported, exported, organizationZone);
        return {
            zone,
            identity: costDayIdentity(imported, exported, zone),
            importTariffId: tariffId(imported),
            exportTariffId: tariffId(exported)
        };
    } catch (err) {
        if (!isRefusal(err)) throw err;
        return null;
    }
}

export function groupBy<T, K>(
    items: readonly T[],
    keyOf: (item: T) => K
): Map<K, T[]> {
    const out = new Map<K, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        const list = out.get(key);
        if (list) list.push(item);
        else out.set(key, [item]);
    }
    return out;
}

export function utcDayStart(ms: number): number {
    return ms - (ms % DAY_MS);
}

export function sqlState(err: unknown): string | undefined {
    return typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        typeof err.code === 'string'
        ? err.code
        : undefined;
}
