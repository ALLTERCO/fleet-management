import {buildCacheKey} from './placesDashboardsGeocodingCache.util';

import type {ReverseGeocodeRequest} from '../types/placesDashboardsReverseGeocoder.types';

export function coordinateCacheKey(request: ReverseGeocodeRequest): string {
    const language = request.language?.trim().toLowerCase() || '_';
    return buildCacheKey({
        query: `reverse:${request.lat.toFixed(5)},${request.lng.toFixed(5)}:${language}`,
        limit: 1
    });
}
