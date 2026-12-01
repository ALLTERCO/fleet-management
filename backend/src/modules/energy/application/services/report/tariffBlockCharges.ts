// Marginal block tariff charge, reset on the tariff's local billing anchor, never UTC

import {billingPeriodIndexAt} from '@platform/shared/services/reportPeriod';

import {
    marginalUnitPrice,
    steppedCharge
} from '../../utils/energyTariffBlockCharges.util';

import type {BlockPriceIndex} from '../../types/energyTariffBlockCharges.types';
import type {
    BlockBucketUsage,
    BlockPriceIndexRequest,
    BlockUsageRow
} from '../../types/energyTariffBlockChargesReport.types';

/** Walk buckets oldest-first per period, charging each the stepped-charge difference */
export function buildBlockPriceIndex(
    request: BlockPriceIndexRequest
): BlockPriceIndex {
    const {blocks, timezone, billingDay} = request;
    const byPeriod = new Map<number, BlockBucketUsage[]>();
    for (const bucket of request.buckets) {
        const period = billingPeriodIndexAt(bucket.at, timezone, billingDay);
        const list = byPeriod.get(period);
        if (list) list.push(bucket);
        else byPeriod.set(period, [bucket]);
    }

    const prices = new Map<number, number>();
    for (const buckets of byPeriod.values()) {
        let used = 0;
        for (const bucket of [...buckets].sort(
            (a, b) => a.at.getTime() - b.at.getTime()
        )) {
            // Empty bucket quotes the next unit's rate so the price is never NaN
            if (!(bucket.units > 0)) {
                prices.set(
                    bucket.at.getTime(),
                    marginalUnitPrice(used, blocks)
                );
                continue;
            }
            const charge =
                steppedCharge(used + bucket.units, blocks.steps) -
                steppedCharge(used, blocks.steps);
            prices.set(
                bucket.at.getTime(),
                charge / bucket.units + blocks.surcharge
            );
            used += bucket.units;
        }
    }

    return {
        priceAt: (bucket) => prices.get(new Date(bucket).getTime()) ?? null
    };
}

/** Blocks follow the metered total: rows at one instant share one running total and rate */
export function blockBucketsFromRows(
    rows: readonly BlockUsageRow[],
    eligible: (at: Date) => boolean = () => true
): BlockBucketUsage[] {
    // Keyed by instant: the driver hands each row its own Date object.
    const byBucket = new Map<number, BlockBucketUsage>();
    const rejected = new Set<number>();
    for (const row of rows) {
        const at = new Date(row.bucket);
        const instant = at.getTime();
        if (rejected.has(instant)) continue;
        let usage = byBucket.get(instant);
        if (!usage) {
            // Buckets outside the contract dates are unbilled so must not use up block allowance
            if (!eligible(at)) {
                rejected.add(instant);
                continue;
            }
            usage = {at, bucket: row.bucket, units: 0};
            byBucket.set(instant, usage);
        }
        usage.units += row.consumptionUnits;
    }
    return [...byBucket.values()];
}
