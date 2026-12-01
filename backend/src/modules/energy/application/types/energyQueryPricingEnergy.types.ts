import {GasConversionRepository} from '../../adapters/repositories/gasConversionRepository';

import type {EnergyQueryPricingSummary} from '@contracts/energy';
import type {EnergyRepository} from '../../adapters/repositories/energyRepository';
import type {Energy15minCostRow} from '../../public/types/energy.reportPricing.types';
import type {BucketPricing} from '../../public/types/energy.reportTariffPoints.types';
import type {
    PricingGroup,
    PricingGroupTariffs
} from './energyPricingFold.types';
import type {EnergyPricingChannelWindow} from './energyQueryPricing.types';

/** Per-device and per-bucket breakdowns slice the same rows, so both must agree exactly */
export interface UsageAccumulator {
    hasMeasurement: boolean;
    importConfigured: boolean;
    exportConfigured: boolean;
    quantity: number;
    pricedQuantity: number;
    unpricedQuantity: number;
    returnedQuantity: number;
    unpricedReturnedQuantity: number;
    /** Rule R sums, so a line rounds the way the summary does. */
    cost: bigint;
    exportCredit: bigint;
    estimatedQuantity: number;
    tariffIds: Set<number>;
    exportTariffIds: Set<number>;
    assignmentSources: Set<string>;
    exportAssignmentSources: Set<string>;
    currencies: Set<string>;
    exportCurrencies: Set<string>;
}

export interface DeviceUsageAccumulator extends UsageAccumulator {
    device: string;
}

export interface BucketUsageAccumulator extends UsageAccumulator {
    bucketStart: Date;
}

export type PricingRepo = Pick<
    EnergyRepository,
    'queryEnergy15minByChannel' | 'resolveDeviceJoinDates'
>;

/** The row groups one pass priced, and what its breakdowns need. */
export interface BuiltPricing {
    groups: Map<string, PricingGroup>;
    gasConversions: Map<
        number,
        NonNullable<EnergyQueryPricingSummary['gasConversions']>[number]
    >;
    /** Priced rows with their price, kept only when a breakdown needs the cost engine. */
    covered: Array<{row: Energy15minCostRow; pricing: BucketPricing}>;
    deviceUsage: Map<number, DeviceUsageAccumulator>;
    bucketUsage: Map<number, BucketUsageAccumulator>;
    channelWindows: Map<string, EnergyPricingChannelWindow>;
}

/** Groups key by tariffs by default; the daily store keys by channel and day as well. */
export type PricingGroupKey = (
    row: Energy15minCostRow,
    tariffs: PricingGroupTariffs
) => string;

/** One pricing call's gas lookups; the call's org and range are fixed. */
export interface GasLookupCache {
    // By device|channel.
    profileLists: Map<
        string,
        ReturnType<GasConversionRepository['listProfiles']>
    >;
    profiles: Map<
        string,
        ReturnType<GasConversionRepository['resolveProfile']>
    >;
    // By pricing zone.
    calorificValues: Map<
        number,
        ReturnType<GasConversionRepository['resolveCalorificValues']>
    >;
}
