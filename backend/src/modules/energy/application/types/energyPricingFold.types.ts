import type {EnergyQueryPricingSummary} from '@contracts/energy';
import type {TariffSpec} from '@contracts/tariff';
import type {TariffQuantityMetric} from './energyTariffQuantity.types';

export interface FallbackTariff {
    tariff: TariffSpec | null;
    source: 'explicit' | 'none';
}

/** Rows that share their import and export tariff, summed under rule R. */
export interface PricingGroup {
    importTariff: TariffSpec | null;
    importSource: string;
    exportTariff: TariffSpec | null;
    exportSource: string;
    rows: number;
    /** Rows with returned energy; only they put the export tariff in play. */
    returnedRows: number;
    estimatedRows: number;
    consumption: bigint;
    returned: bigint;
    cost: bigint;
    dayCost: bigint;
    nightCost: bigint;
    estimated: bigint;
    exportCredit: bigint;
}

export interface PricingGroupTariffs {
    importTariff: TariffSpec | null;
    importSource: string;
    exportTariff: TariffSpec | null;
    exportSource: string;
}

export interface PricingFoldContext {
    fallback: FallbackTariff;
    explicitExportTariff: TariffSpec | null;
    /** An assignment resolved a tariff id for a point in scope. */
    importAssigned: boolean;
    exportAssigned: boolean;
    quantityMetric: TariffQuantityMetric;
    gasConversions: ReadonlyMap<
        number,
        NonNullable<EnergyQueryPricingSummary['gasConversions']>[number]
    >;
}
