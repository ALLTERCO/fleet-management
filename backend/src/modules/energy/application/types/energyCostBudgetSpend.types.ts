import {type EnergyRepository} from '../../adapters/repositories/energyRepository';
import {CostDayRead} from '../services/energy/costDayRead';

import type {CostBudgetPeriod} from '../../public/types/energy.costBudgetSpend.types';

export type PricingCalculator = CostDayRead['priceEnergyQueryFromStore'];

export interface CostBudgetSpendDeps {
    repo?: Pick<
        EnergyRepository,
        | 'queryEnergy15minByChannel'
        | 'resolveDeviceJoinDates'
        | 'queryEmIncompleteRanges'
    >;
    calculatePricing?: PricingCalculator;
}

export interface PriceSliceParams {
    calculate: PricingCalculator;
    repo: NonNullable<CostBudgetSpendDeps['repo']>;
    organizationId: string;
    device: {id: number; shellyID: string};
    from: Date;
    to: Date;
}

export interface PriceSlicesParams {
    calculate: PricingCalculator;
    repo: NonNullable<CostBudgetSpendDeps['repo']>;
    organizationId: string;
    device: {id: number; shellyID: string};
    period: CostBudgetPeriod;
}
