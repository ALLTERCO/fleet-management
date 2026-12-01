import type {EnergyRepository} from '../../adapters/repositories/energyRepository';
import type {TariffQuantityMetric} from './energyTariffQuantity.types';

export interface MeteredZeroRequest {
    repo: Pick<
        EnergyRepository,
        'queryChannelEnergyTotals' | 'queryOperationalMetric15minByChannel'
    >;
    internalIds: readonly number[];
    from: Date;
    to: Date;
    metric: TariffQuantityMetric;
}
