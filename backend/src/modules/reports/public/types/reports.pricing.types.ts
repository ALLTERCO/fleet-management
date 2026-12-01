// Pricing shapes the reports module shares with other modules; energy owns them.

import type {Energy15minCostRow as EnergyCostRow} from '../../../energy/public/types/energy.reportPricing.types';
import type {
    BucketPricing as EnergyBucketPricing,
    LivePricePoint as EnergyLivePricePoint,
    LivePriceReader as EnergyLivePriceReader,
    PerPointPricingPlan as EnergyPerPointPricingPlan,
    PerPointTariffResolution as EnergyPerPointTariffResolution,
    PerPointTariffSource as EnergyPerPointTariffSource,
    PointTariffSelection as EnergyPointTariffSelection,
    TariffReader as EnergyTariffReader
} from '../../../energy/public/types/energy.reportTariffPoints.types';

export type BucketPricing = EnergyBucketPricing;
export type LivePricePoint = EnergyLivePricePoint;
// Reader seams so tests can inject pool-backed stubs.
export type TariffReader = EnergyTariffReader;
export type LivePriceReader = EnergyLivePriceReader;
export type Energy15minCostRow = EnergyCostRow;
export type PerPointTariffSource = EnergyPerPointTariffSource;
export type PointTariffSelection = EnergyPointTariffSelection;
export type PerPointTariffResolution = EnergyPerPointTariffResolution;
export type PerPointPricingPlan = EnergyPerPointPricingPlan;
