import type {CarbonPriceSpec} from '@contracts/carbon.js';
import type {ResolvedEmissionFactor} from './energyCarbonAccounting.types';

export interface CarbonAccountingInput {
    quantity: number;
    factor: ResolvedEmissionFactor;
    price?: Required<CarbonPriceSpec> | null;
    priceRequested?: boolean;
}
