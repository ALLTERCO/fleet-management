// Coverage and scope shapes the reports module shares with other modules.

import type {EnergyIncompleteRange} from '../../../../types/api/energy';
import type {QuantityCoverageInterval as EnergyQuantityCoverageInterval} from '../../../energy/public/types/energy.reportPricing.types';

export interface BoundedIncompleteRanges {
    incompleteRanges: EnergyIncompleteRange[];
    incompleteRangeCount: number;
}

// When the devices a request asked about joined the fleet. Read lazily: only a
// refusal needs the dates, so a priced read never pays for the lookup.
export interface FleetJoinScope {
    /** Every device in the requested scope, not only the ones with rows. */
    internalIds: readonly number[];
    readJoinDates(
        internalIds: readonly number[]
    ): Promise<ReadonlyMap<number, Date | null>>;
}

/** Fleet-supported interval for an honest quote. */
export type QuantityCoverageInterval = EnergyQuantityCoverageInterval;

export interface ScopeNode {
    id: number;
    name: string;
    parentId: number | null;
}
