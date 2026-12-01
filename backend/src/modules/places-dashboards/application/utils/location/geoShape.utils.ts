import {DomainError} from '@platform/shared/errors/domainError';

import type {LocationGeoShape} from '../../types/placesDashboardsGeoShape.types';

export function validateGeoShape(geo: LocationGeoShape | null): void {
    if (geo === null) return;
    const source = geo.source ?? 'manual';
    if (source === 'autocomplete') requireAutocompleteFields(geo);
    if (source === 'manual') rejectManualWithUpstreamRefs(geo);
}

function requireAutocompleteFields(geo: LocationGeoShape): void {
    if (!geo.verifiedAt) {
        throw DomainError.invalidParams('autocomplete geo requires verifiedAt');
    }
}

function rejectManualWithUpstreamRefs(geo: LocationGeoShape): void {
    if (geo.geonameid !== undefined) {
        throw DomainError.invalidParams('manual geo cannot carry geonameid');
    }
    if (geo.matchedName !== undefined) {
        throw DomainError.invalidParams('manual geo cannot carry matchedName');
    }
}
