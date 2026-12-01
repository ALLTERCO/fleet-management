import {type EnergyRepository} from '../../adapters/repositories/energyRepository';
import {CounterTotal} from '../services/billing/counterTotal';

import type {TariffSpec} from '@contracts/tariff';
import type {CounterPricing} from './energyCounterTotal.types';
import type {EnergyPricingChannelWindow} from './energyQueryPricing.types';
import type {TariffQuantityMetric} from './energyTariffQuantity.types';

export interface QuoteTariffReader {
    get(org: string, id: number): Promise<TariffSpec | null>;
}

export interface CounterTotalsInput {
    counterTotal: CounterTotal;
    repo: EnergyRepository;
    orgId: string;
    scope: {
        internalIds: readonly number[];
        idMap: Readonly<Record<number, string>>;
    };
    channelKeys: ReadonlySet<string> | null;
    from: Date;
    to: Date;
    metric: TariffQuantityMetric;
    pricing: CounterPricing;
    channelWindows: readonly EnergyPricingChannelWindow[];
}
