// Shapes the pricing port passes: cost row, join scope, covered interval, summary, PV refs

import type {TariffSpec, TariffTaxSpec} from '@contracts/tariff';
import type {
    TariffComponentCalculation,
    TariffDemandChargeResult,
    TariffDemandSample
} from './energy.tariffCharges.types';

/** One merged row per (device, channel, 15-minute bucket), in the tariff's billed unit. */
export interface Energy15minCostRow {
    device: number;
    channel: number;
    // Start of the 15-min bucket: a Date from pg, ISO text from fixtures.
    bucket: Date | string;
    /** Consumption already converted to the tariff's billed unit. */
    consumptionUnits: number;
    /** Returned quantity in the same billed unit; zero when unsupported. */
    returnedUnits: number;
}

/** When the devices a request asked about joined the fleet; read only for a refusal. */
export interface FleetJoinScope {
    /** Every device in the requested scope, not only the ones with rows. */
    internalIds: readonly number[];
    readJoinDates(
        internalIds: readonly number[]
    ): Promise<ReadonlyMap<number, Date | null>>;
}

/** Fleet-supported interval for an honest quote. */
export interface QuantityCoverageInterval {
    status: 'complete' | 'partial';
    requestedFrom: Date;
    requestedTo: Date;
    coveredFrom: Date;
    coveredTo: Date;
    fraction: number;
}

export interface QuantityCoverageOptions {
    /** Report the sub-period the fleet recorded instead of refusing a late-starting range */
    clampToRecorded?: boolean;
}

/** What a bill charge summary is priced from; no report rows (energy passes none). */
export interface BillChargeSummaryRequest {
    tariff: TariffSpec | null;
    peakPowerW: number;
    periodDays: number;
    fromDate: Date;
    toDate: Date;
    energyCost: number;
    /** Consumption expressed in the tariff billed unit. */
    consumptionUnits?: number;
    currencySymbol: string;
    /** Complete stored 15-minute fleet demand buckets. */
    demandSamples?: readonly TariffDemandSample[];
}

/** Demand, standing, taxes and components of one bill, and its total. */
export interface BillChargeSummaryResult {
    billingMonths: number;
    demand: number;
    demandResult: TariffDemandChargeResult | null;
    standing: number;
    taxes: readonly TariffTaxSpec[];
    fractionDigits: number;
    complete: boolean;
    components: TariffComponentCalculation;
    total: number | null;
}

/** One PV meter point as (shellyID, channel). */
interface PvMeterPointRef {
    device: string;
    channel: number | null;
}

/** Grid and generation meter refs derived from logical-meter roles. */
export interface PvMeterRoleRefs {
    gridRefs: PvMeterPointRef[];
    generationRefs: PvMeterPointRef[];
}

/** One observed bucket the period projection measures a pace from. */
interface PeriodProjectionSample {
    /** Bucket timestamp; anything Date can parse. */
    readonly date: string | Date;
    readonly consumption_kwh: number;
}

/** What a period-total projection runs on: the period so far and, when known, its own buckets. */
export interface PeriodProjectionInput {
    readonly kwhSoFar: number;
    readonly costSoFar: number;
    readonly from: Date;
    readonly to: Date;
    readonly now: Date;
    /** With a series the projection runs on whole days; without one on elapsed time. */
    readonly series?: readonly PeriodProjectionSample[];
    /** Flat, always-on draw per day that does not scale with activity. */
    readonly baselineKWhPerDay?: number;
}

/** The projected period total and how far it can be trusted. */
export interface PeriodProjectionResult {
    readonly projectedKWh: number;
    readonly projectedCost: number;
    /** Half-width of the expected range as a fraction; null when there is nothing to project. */
    readonly confidenceBand: number | null;
    /** True iff a partial period's remainder was extrapolated. */
    readonly extrapolated: boolean;
}

/** What a readable projection range is built from. */
export interface PeriodProjectionRangeInput {
    projectedKWh: number;
    confidenceBand: number | null;
}
