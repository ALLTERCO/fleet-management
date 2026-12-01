import {LOCATION_KINDS, type LocationKind} from '@contracts/location';

import {hasAddressField} from './placesDashboardsGeographyAncestors.util';
import {isValidParentage} from './placesDashboardsKindDescriptors.util';

import type {GeographyLevel} from '../types/placesDashboardsGeographyAncestorsLocation.types';
import type {ResolvedAddress} from '../types/placesDashboardsGeographyAncestorsLocation2.types';

/** Kinds with an address that may hang under geography; derived so new kinds are not missed */
export const GEOGRAPHY_BACKFILL_KINDS: readonly LocationKind[] =
    LOCATION_KINDS.filter(
        (kind) => hasAddressField(kind) && deepestLevelFor(kind) !== null
    );

// Trim levels to what this kind may hang under; a building never sits right under a city
export function plannedLevels(
    kind: LocationKind,
    address: ResolvedAddress
): GeographyLevel[] {
    const levels: GeographyLevel[] = ['country'];
    if (address.region !== null) levels.push('region');
    if (address.city !== null) levels.push('city');
    while (levels.length > 0) {
        const deepest = levels.at(-1);
        if (deepest !== undefined && isValidParentage(kind, deepest)) break;
        levels.pop();
    }
    return levels;
}

function deepestLevelFor(kind: LocationKind): GeographyLevel | null {
    const levels: GeographyLevel[] = ['city', 'region', 'country'];
    return levels.find((level) => isValidParentage(kind, level)) ?? null;
}
