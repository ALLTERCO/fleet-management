// Port for cost rows, coverage gates, pricing plan, PV refs and projection; app wires it
import type {EnergyLogicalMeter} from '@contracts/energy';
import type {Energy15minByChannelRow} from '../../application/types/energyRepository.types';
import type {TariffQuantityMetric} from '../../application/types/energyTariffQuantity.types';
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
} from '../types/energy.reportPricing.types';
import type {
    PerPointPricingPlan,
    PerPointPricingRequest
} from '../types/energy.reportTariffPoints.types';

/** The report pricing helpers energy forwards to reports. */
export abstract class EnergyReportPricing {
    /** Merges the two energy tags into one row per (device, channel, bucket); metric defaults to electricity/kWh. */
    public abstract buildEnergyCostRows(
        rows: readonly Energy15minByChannelRow[],
        metric?: TariffQuantityMetric
    ): Energy15minCostRow[];

    /** Shared key for splicing 15-min costs onto a display row (bucket + device). */
    public abstract displayBucketKey(
        bucketIso: string | Date,
        granularity: string,
        device: number
    ): string;

    /** Rejects with the coverage refusal when the rows do not cover the requested period. */
    public abstract assertQuantityCoverage(
        rows: readonly {bucket: Date | string}[],
        requestedFrom: Date,
        metric: TariffQuantityMetric,
        joinScope: FleetJoinScope | null
    ): Promise<void>;

    /** The interval the rows cover; rejects with the coverage refusal when they cannot. */
    public abstract resolveQuantityCoverageInterval(
        rows: readonly {bucket: Date | string}[],
        requestedFrom: Date,
        requestedTo: Date,
        metric: TariffQuantityMetric,
        joinScope: FleetJoinScope | null,
        options?: QuantityCoverageOptions
    ): Promise<QuantityCoverageInterval>;

    /** Throws when a returned-priced point has no returned data from the period start. */
    public abstract assertReturnedQuantityCoverage(
        rows: readonly Energy15minByChannelRow[],
        requestedFrom: Date,
        metric: TariffQuantityMetric,
        points: readonly {device: number; channel: number}[]
    ): void;

    /** The per-point tariff plan reports price with, uncovered rows kept explicit. */
    public abstract buildPerPointPricingPlan(
        req: PerPointPricingRequest
    ): Promise<PerPointPricingPlan>;

    /** The bill's demand, standing, taxes, components and total; null without a tariff. */
    public abstract calculateBillChargeSummary(
        req: BillChargeSummaryRequest
    ): BillChargeSummaryResult | null;

    /** Grid and generation refs from logical-meter roles, scoped to the device map. */
    public abstract pvRefsFromMeters(
        meters: readonly EnergyLogicalMeter[],
        deviceMap: ReadonlyMap<number, string>
    ): PvMeterRoleRefs;

    /** The end-of-period run rate from the period so far, with its confidence band. */
    public abstract projectPeriodTotal(
        input: PeriodProjectionInput
    ): PeriodProjectionResult;

    /** The projection as a readable range ("290 to 310"); null without a band. */
    public abstract projectionRange(
        input: PeriodProjectionRangeInput
    ): string | null;
}
