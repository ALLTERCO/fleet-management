import type {EmissionFactorSpec} from '@contracts/carbon.js';
import type {EmissionFactorOverlapSelector} from './energyCarbonRepository.types.js';

export interface CarbonBreakdownFactorRepository {
    listOverlappingFactors(
        org: string,
        selector: EmissionFactorOverlapSelector
    ): Promise<Required<EmissionFactorSpec>[]>;
}
