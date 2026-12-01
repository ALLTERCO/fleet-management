// The slot behind energy's report-pricing port; app fills it while Nest builds the context.

import {notWired} from '../../utils/energyReportPricingSlot.util';

import type {EnergyLogicalMeter} from '@contracts/energy';
import type {EnergyReportPricing} from '../../../public/ports/energy.reportPricing.port';
import type {
    BillChargeSummaryRequest,
    BillChargeSummaryResult,
    Energy15minCostRow,
    FleetJoinScope,
    PeriodProjectionInput,
    PeriodProjectionRangeInput,
    PeriodProjectionResult,
    PvMeterRoleRefs,
    QuantityCoverageInterval,
    QuantityCoverageOptions
} from '../../../public/types/energy.reportPricing.types';
import type {
    PerPointPricingPlan,
    PerPointPricingRequest
} from '../../../public/types/energy.reportTariffPoints.types';
import type {Energy15minByChannelRow} from '../../types/energyRepository.types';
import type {TariffQuantityMetric} from '../../types/energyTariffQuantity.types';

// One slot, filled by app while Nest builds the context.
const slot: {pricing?: EnergyReportPricing} = {};

export function setEnergyReportPricing(
    pricing: EnergyReportPricing | undefined
): void {
    slot.pricing = pricing;
}

function wired(): EnergyReportPricing {
    if (!slot.pricing) throw notWired();
    return slot.pricing;
}

/** Merged cost rows from reports; throws while unset. */
export function buildEnergyCostRows(
    rows: readonly Energy15minByChannelRow[],
    metric?: TariffQuantityMetric
): Energy15minCostRow[] {
    return wired().buildEnergyCostRows(rows, metric);
}

/** The display bucket key from reports; throws while unset. */
export function displayBucketKey(
    bucketIso: string | Date,
    granularity: string,
    device: number
): string {
    return wired().displayBucketKey(bucketIso, granularity, device);
}

/** Reports' quantity coverage gate; rejects while unset. */
export function assertQuantityCoverage(
    rows: readonly {bucket: Date | string}[],
    requestedFrom: Date,
    metric: TariffQuantityMetric,
    joinScope: FleetJoinScope | null
): Promise<void> {
    return slot.pricing
        ? slot.pricing.assertQuantityCoverage(
              rows,
              requestedFrom,
              metric,
              joinScope
          )
        : Promise.reject(notWired());
}

/** Reports' covered quantity interval; rejects while unset. */
export function resolveQuantityCoverageInterval(
    rows: readonly {bucket: Date | string}[],
    requestedFrom: Date,
    requestedTo: Date,
    metric: TariffQuantityMetric,
    joinScope: FleetJoinScope | null,
    options?: QuantityCoverageOptions
): Promise<QuantityCoverageInterval> {
    return slot.pricing
        ? slot.pricing.resolveQuantityCoverageInterval(
              rows,
              requestedFrom,
              requestedTo,
              metric,
              joinScope,
              options
          )
        : Promise.reject(notWired());
}

/** Reports' returned quantity coverage gate; throws while unset. */
export function assertReturnedQuantityCoverage(
    rows: readonly Energy15minByChannelRow[],
    requestedFrom: Date,
    metric: TariffQuantityMetric,
    points: readonly {device: number; channel: number}[]
): void {
    wired().assertReturnedQuantityCoverage(rows, requestedFrom, metric, points);
}

/** Reports' per-point pricing plan; rejects while unset. */
export function buildPerPointPricingPlan(
    req: PerPointPricingRequest
): Promise<PerPointPricingPlan> {
    return slot.pricing
        ? slot.pricing.buildPerPointPricingPlan(req)
        : Promise.reject(notWired());
}

/** Reports' bill charge summary; throws while unset. */
export function calculateBillChargeSummary(
    req: BillChargeSummaryRequest
): BillChargeSummaryResult | null {
    return wired().calculateBillChargeSummary(req);
}

/** Reports' PV refs from logical-meter roles; throws while unset. */
export function pvRefsFromMeters(
    meters: readonly EnergyLogicalMeter[],
    deviceMap: ReadonlyMap<number, string>
): PvMeterRoleRefs {
    return wired().pvRefsFromMeters(meters, deviceMap);
}

/** Reports' period-total projection; throws while unset. */
export function projectPeriodTotal(
    input: PeriodProjectionInput
): PeriodProjectionResult {
    return wired().projectPeriodTotal(input);
}

/** Reports' readable projection range; throws while unset. */
export function projectionRange(
    input: PeriodProjectionRangeInput
): string | null {
    return wired().projectionRange(input);
}
