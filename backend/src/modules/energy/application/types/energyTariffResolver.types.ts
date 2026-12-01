import {type TariffBand} from '@contracts/tariff';

export interface TariffPricing {
    price: number;
    // True when the window carries the season's peak price; a single-window season is day
    isDay: boolean;
    /** Which named band the window is, or null when Fleet cannot say. */
    band: TariffBand | null;
}
