import type {TariffResolutionPoint, TariffSpec} from '@contracts/tariff.js';
import type {TariffRepository} from '../../adapters/repositories/tariffRepository.js';

export interface TariffPricingReader {
    resolveAssignments(
        org: string,
        points: readonly TariffResolutionPoint[]
    ): Promise<Awaited<ReturnType<TariffRepository['resolveAssignments']>>>;
    get(org: string, id: number): Promise<TariffSpec | null>;
}
