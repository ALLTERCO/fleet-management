import type {EnergyCommodity} from '@contracts/energy';
import type {TariffBilledUnit} from '@contracts/tariff';

export interface TariffQuantityMetric {
    commodity: EnergyCommodity;
    billedUnit: TariffBilledUnit;
    consumptionTag: string;
    returnedTag: string | null;
    storedUnitsPerBilledUnit: number;
    requiresConversion?: 'gas';
}
