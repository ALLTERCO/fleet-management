import {BILL_QUOTE_MAX_SERIES_BUCKETS} from '@contracts/bill';
import {DomainError} from '@platform/shared/errors/domainError';

import {seriesBucketCount} from './energy/seriesBuckets.utils';

import type {
    BillQuoteAvoidedImportCost,
    BillQuoteParams
} from '@contracts/bill';
import type {EnergyQueryPricingAvoidedImportCost} from '../types/energyQueryPricing.types';

/** A series is response size, not read work: own ceiling; reject over-fine, never truncate */
export function assertQuoteSeriesWorkload(
    from: Date,
    to: Date,
    seriesBucket: BillQuoteParams['seriesBucket']
): void {
    if (!seriesBucket) return;
    const buckets = seriesBucketCount(from, to, seriesBucket);
    if (buckets > BILL_QUOTE_MAX_SERIES_BUCKETS) {
        throw new DomainError('ValidationFailed', {
            message:
                `A '${seriesBucket}' series over this period needs ${buckets} buckets, ` +
                `over the ${BILL_QUOTE_MAX_SERIES_BUCKETS} a synchronous quote returns. ` +
                'Choose a coarser bucket or a shorter period.',
            field: 'seriesBucket'
        });
    }
}

/** Nothing captured means pricing never judged: report unavailable, never a zero saving */
export function publicAvoidedImportCost(
    captured: EnergyQueryPricingAvoidedImportCost | null
): BillQuoteAvoidedImportCost {
    const base = captured ?? {
        status: 'unavailable' as const,
        currency: null,
        billedUnit: '',
        generationQuantity: null,
        exportedQuantity: null,
        selfConsumedQuantity: null,
        avoidedCost: null,
        tariffIds: [],
        warnings: [
            {
                code: 'counterfactual_not_evaluated',
                message:
                    'Fleet did not evaluate self-consumption for this quote.'
            }
        ],
        missingConfigurationReasons: ['counterfactual_not_evaluated']
    };
    return {
        basis: 'counterfactual_estimate',
        method: 'measured_generation_minus_export',
        ...base
    };
}
