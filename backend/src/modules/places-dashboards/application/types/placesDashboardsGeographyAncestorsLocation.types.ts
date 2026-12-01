import {type GeographySkipReason} from '@contracts/location';

import type {CreatedAncestor} from './placesDashboardsGeographyAncestors.types';

/** The levels Fleet can derive from a postal address, shallowest first. */
export type GeographyLevel = 'country' | 'region' | 'city';

export interface EnsureGeographyResult {
    outcome: 'created' | 'adopted' | 'skipped';
    reason: GeographySkipReason | null;
    parentLocationId: number | null;
    createdAncestors: CreatedAncestor[];
}

// ---- chain construction -----------------------------------------------------

export interface EnsuredNode {
    id: number;
    created: CreatedAncestor | null;
}

export interface ExistingNode {
    id: number;
    kind: string;
}
