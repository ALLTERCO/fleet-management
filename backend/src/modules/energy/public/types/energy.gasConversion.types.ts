// Gas volume-to-energy shapes: profile, published calorific values and report disclosure

import type {TariffBilledUnit} from '@contracts/tariff';

export type GasMeteredUnit = 'm3' | 'ft3' | 'ccf';
export type GasBilledUnit = Extract<
    TariffBilledUnit,
    'kWh' | 'therm' | 'MMBtu' | 'GJ'
>;
export interface GasConversionProfile {
    id: number;
    pricingZoneId: number;
    meteredUnit: GasMeteredUnit;
    billedUnit: GasBilledUnit;
    volumeState: 'corrected' | 'uncorrected';
    correctionMode:
        | 'none'
        | 'statutory_constant'
        | 'altitude_formula'
        | 'zone_table'
        | 'computed_PZ'
        | 'computed_TPZ';
    correctionFactor: number | null;
    metricFactor: number | null;
    /** MJ in one billed unit; explicit profile data, never inferred. */
    energyDivisor: number;
    revision: number;
    timezone: string;
    dayBoundary: string;
    sourceReference: string;
    /** Local gas-day validity, with an exclusive upper bound. */
    effectiveFrom?: string;
    effectiveTo?: string | null;
}

export interface GasCalorificValue {
    id: number;
    gasDay: string;
    value: number;
    unit: 'MJ/m3' | 'kWh/m3';
    weighting: 'none' | 'quantity';
    roundingRule: 'none' | 'truncate_0_1';
    revision: number;
    publishedAt: string;
    sourceReference: string;
}

export interface GasConversionDisclosure {
    profileId: number;
    profileRevision: number;
    meteredUnit: GasMeteredUnit;
    billedUnit: GasBilledUnit;
    volumeState: 'corrected' | 'uncorrected';
    correctionMode: GasConversionProfile['correctionMode'];
    correctionFactor: number;
    metricFactor: number;
    energyDivisor: number;
    calorificValues: Array<{
        gasDay: string;
        id: number;
        revision: number;
        value: number;
        unit: GasCalorificValue['unit'];
        sourceReference: string;
    }>;
}
