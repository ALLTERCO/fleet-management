import type {
    TariffResolutionPoint,
    TariffResolvedAssignment,
    TariffSpec
} from '@contracts/tariff';
import type {TariffAssignmentRow} from './energyTariffRepository.types';

export interface ScopeDayZoneTariffs {
    listAssignments(org: string): Promise<TariffAssignmentRow[]>;
    resolveAssignments(
        org: string,
        points: readonly TariffResolutionPoint[]
    ): Promise<TariffResolvedAssignment[]>;
    get(org: string, id: number): Promise<TariffSpec | null>;
}
