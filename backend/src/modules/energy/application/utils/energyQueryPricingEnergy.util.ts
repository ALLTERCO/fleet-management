import {type TariffSpec} from '@contracts/tariff';
import {DomainError} from '@platform/shared/errors/domainError';

import {seriesBucketStart} from './energy/seriesBuckets.utils';
import {pricingQuantityMetric} from './energyQueryPricing.util';
import {tariffQuantityMetric} from './report/tariffQuantity.utils';

import type {BillQuoteSeriesBucket} from '@contracts/bill';
import type {EnergyQueryPricingSummary} from '@contracts/energy';
import type {
    BucketUsageAccumulator,
    DeviceUsageAccumulator,
    UsageAccumulator
} from '../types/energyQueryPricingEnergy.types';

export function assertTariffQuantity(
    tariff: TariffSpec,
    requested: ReturnType<typeof pricingQuantityMetric>
): void {
    const configured = tariffQuantityMetric(tariff);
    if (
        !configured ||
        configured.commodity !== requested.commodity ||
        (configured.billedUnit !== requested.billedUnit &&
            !(
                requested.commodity === 'gas' &&
                configured.requiresConversion === 'gas'
            ))
    ) {
        throw new DomainError('ValidationFailed', {
            message:
                `Tariff ${tariff.id ?? '(unsaved)'} does not price ` +
                `${requested.commodity} in ${requested.billedUnit}.`,
            field: 'pricing.tariffId'
        });
    }
}

export function mergeGasDisclosure(
    disclosures: Map<
        number,
        NonNullable<EnergyQueryPricingSummary['gasConversions']>[number]
    >,
    disclosure:
        | NonNullable<EnergyQueryPricingSummary['gasConversions']>[number]
        | null
): void {
    if (!disclosure) return;
    const prior = disclosures.get(disclosure.profileId);
    const revisions = new Map<number, number>();
    for (const item of [prior, disclosure]) {
        if (!item) continue;
        item.calorificValueIds.forEach((id, index) => {
            revisions.set(id, item.calorificValueRevisions[index]);
        });
    }
    const calorificValueIds = [...revisions.keys()].sort(
        (left, right) => left - right
    );
    disclosures.set(disclosure.profileId, {
        ...disclosure,
        calorificValueIds,
        calorificValueRevisions: calorificValueIds.map(
            (id) => revisions.get(id)!
        )
    });
}

function emptyUsage(): UsageAccumulator {
    return {
        hasMeasurement: false,
        importConfigured: false,
        exportConfigured: false,
        quantity: 0,
        pricedQuantity: 0,
        unpricedQuantity: 0,
        returnedQuantity: 0,
        unpricedReturnedQuantity: 0,
        cost: 0n,
        exportCredit: 0n,
        estimatedQuantity: 0,
        tariffIds: new Set(),
        exportTariffIds: new Set(),
        assignmentSources: new Set(),
        exportAssignmentSources: new Set(),
        currencies: new Set(),
        exportCurrencies: new Set()
    };
}

export function emptyDeviceUsage(device: string): DeviceUsageAccumulator {
    return {device, ...emptyUsage()};
}

/** Tally for the row's series bucket, created on first use; empty buckets are never made */
export function bucketAccumulatorFor(
    accumulators: Map<number, BucketUsageAccumulator>,
    rowBucket: Date | string,
    seriesBucket: BillQuoteSeriesBucket
): BucketUsageAccumulator {
    const start = seriesBucketStart(new Date(rowBucket), seriesBucket);
    const key = start.getTime();
    const existing = accumulators.get(key);
    if (existing) return existing;
    const created: BucketUsageAccumulator = {
        bucketStart: start,
        ...emptyUsage()
    };
    accumulators.set(key, created);
    return created;
}
