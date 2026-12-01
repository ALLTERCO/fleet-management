import {Injectable} from '@nestjs/common';

import {EnergyReportPricing} from '../../modules/energy/public/ports/energy.reportPricing.port';
import * as energyReportBillCharges from '../../modules/reports/application/services/report/energyReportBillCharges';
import * as energyReportCost from '../../modules/reports/application/services/report/energyReportCost';
import {EnergyReportTariffPoints} from '../../modules/reports/application/services/report/energyReportTariffPoints';
import * as projection from '../../modules/reports/application/utils/report/projection';
import * as pvFromRoles from '../../modules/reports/application/utils/report/pvFromRoles';

import type {Energy15minByChannelRow} from '../../modules/energy/application/types/energyRepository.types';
import type {TariffQuantityMetric} from '../../modules/energy/application/types/energyTariffQuantity.types';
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
} from '../../modules/energy/public/types/energy.reportPricing.types';
import type {
    PerPointPricingPlan,
    PerPointPricingRequest
} from '../../modules/energy/public/types/energy.reportTariffPoints.types';
import type {EnergyLogicalMeter} from '../../types/api/energy';

/** energy's report-pricing port over reports' energy cost, tariff-point and projection helpers. */
@Injectable()
export class EnergyReportPricingAdapter implements EnergyReportPricing {
    public constructor(
        private readonly tariffPoints: EnergyReportTariffPoints
    ) {}

    public buildEnergyCostRows(
        rows: readonly Energy15minByChannelRow[],
        metric?: TariffQuantityMetric
    ): Energy15minCostRow[] {
        return energyReportCost.buildEnergyCostRows(rows, metric);
    }

    public displayBucketKey(
        bucketIso: string | Date,
        granularity: string,
        device: number
    ): string {
        return energyReportCost.displayBucketKey(
            bucketIso,
            granularity,
            device
        );
    }

    public assertQuantityCoverage(
        rows: readonly {bucket: Date | string}[],
        requestedFrom: Date,
        metric: TariffQuantityMetric,
        joinScope: FleetJoinScope | null
    ): Promise<void> {
        return energyReportCost.assertQuantityCoverage(
            rows,
            requestedFrom,
            metric,
            joinScope
        );
    }

    public resolveQuantityCoverageInterval(
        rows: readonly {bucket: Date | string}[],
        requestedFrom: Date,
        requestedTo: Date,
        metric: TariffQuantityMetric,
        joinScope: FleetJoinScope | null,
        options?: QuantityCoverageOptions
    ): Promise<QuantityCoverageInterval> {
        return energyReportCost.resolveQuantityCoverageInterval(
            rows,
            requestedFrom,
            requestedTo,
            metric,
            joinScope,
            options
        );
    }

    public assertReturnedQuantityCoverage(
        rows: readonly Energy15minByChannelRow[],
        requestedFrom: Date,
        metric: TariffQuantityMetric,
        points: readonly {device: number; channel: number}[]
    ): void {
        energyReportCost.assertReturnedQuantityCoverage(
            rows,
            requestedFrom,
            metric,
            points
        );
    }

    public buildPerPointPricingPlan(
        req: PerPointPricingRequest
    ): Promise<PerPointPricingPlan> {
        return this.tariffPoints.buildPerPointPricingPlan(req);
    }

    public calculateBillChargeSummary(
        req: BillChargeSummaryRequest
    ): BillChargeSummaryResult | null {
        // Energy prices a bill without report rows.
        return energyReportBillCharges.calculateBillChargeSummary({
            ...req,
            rows: []
        });
    }

    public pvRefsFromMeters(
        meters: readonly EnergyLogicalMeter[],
        deviceMap: ReadonlyMap<number, string>
    ): PvMeterRoleRefs {
        return pvFromRoles.pvRefsFromMeters(meters, deviceMap);
    }

    public projectPeriodTotal(
        input: PeriodProjectionInput
    ): PeriodProjectionResult {
        return projection.projectPeriodTotal(input);
    }

    public projectionRange(input: PeriodProjectionRangeInput): string | null {
        return projection.projectionRange(input);
    }
}
