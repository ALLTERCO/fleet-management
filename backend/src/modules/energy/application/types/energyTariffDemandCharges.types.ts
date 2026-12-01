import {type TariffDemandSpec, type TariffDemandUnit} from '@contracts/tariff';

export interface TariffHistoricalDemandPeak {
    at: Date;
    value: number;
    unit: TariffDemandUnit;
}

export interface EligibleParams {
    demand: TariffDemandSpec;
    at: Date;
    timezone: string;
    effectiveFrom?: string | null;
    effectiveTo?: string | null;
}
