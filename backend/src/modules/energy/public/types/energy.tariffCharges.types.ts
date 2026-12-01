// Tariff demand and component charge shapes shared by tariff calculations and reports

import type {
    ApparentPowerMethod,
    TariffDemandUnit,
    TariffPriceComponentSpec
} from '@contracts/tariff';

export interface TariffDemandSample {
    /** Start of a complete stored interval bucket. */
    at: Date;
    /** Average demand over this complete bucket. */
    value: number;
    unit: TariffDemandUnit;
    intervalMinutes: 15 | 30;
}

/** One device's contribution to a stored demand bucket. */
export interface TariffDemandDeviceSample extends TariffDemandSample {
    deviceId: number;
}

export interface TariffDemandPeriodCharge {
    /** Calendar month the period opens in, 'YYYY-MM'. */
    periodKey: string;
    /** Instant the period opens: local billingDay midnight in the tariff zone. */
    periodStart: Date;
    /** Exclusive instant the period closes. */
    periodEnd: Date;
    billingDays: number;
    measuredPeak: number;
    billedPeak: number;
    charge: number;
    peakAt: Date | null;
    ratchetApplied: boolean;
}

export interface TariffDemandChargeResult {
    unit: TariffDemandUnit;
    /** How a kVA peak was measured; null for kW demand. */
    apparentPowerMethod: ApparentPowerMethod | null;
    intervalMinutes: 15 | 30;
    chargePeriod: 'day' | 'month';
    total: number;
    periods: TariffDemandPeriodCharge[];
    complete: boolean;
    reason: string | null;
}

export interface TariffComponentLine {
    code: string;
    name: string;
    sequence: number;
    chargeClass: string;
    basis: TariffPriceComponentSpec['basis'];
    amount: number;
    taxable: boolean;
    effectiveFrom: string | null;
    effectiveTo: string | null;
    sourceReference: string | null;
}

export interface TariffComponentCalculation {
    lines: TariffComponentLine[];
    subtotals: Record<string, number>;
    total: number;
}
