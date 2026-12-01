import type {TariffPriceComponentSpec} from '@contracts/tariff';

export interface TariffComponentCalculationRequest {
    components: readonly TariffPriceComponentSpec[];
    consumptionUnits: number;
    periodDays: number;
    billingMonths: number;
    energy: number;
    demand: number;
    standing: number;
    from: Date;
    to: Date;
    fractionDigits: number;
    timezone: string;
}
