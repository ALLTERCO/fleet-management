// Shapes the completeness port passes: capped incomplete ranges with exact count, and read
import type {EnergyIncompleteRange} from '@contracts/energy';
import type {EnergyRepository} from '../../adapters/repositories/energyRepository';

/** The ranges capped to the response limit; the count says when more exist. */
export interface BoundedIncompleteRanges {
    incompleteRanges: EnergyIncompleteRange[];
    incompleteRangeCount: number;
}

/** The repository read the open-range helpers use. */
export type OpenRangeReader = Pick<EnergyRepository, 'queryEmIncompleteRanges'>;

/** The devices and period an open-range read covers. */
export interface OpenRangeRead {
    ids: readonly number[];
    from: Date;
    to: Date;
}
