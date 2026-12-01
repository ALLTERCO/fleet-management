import type {CacheKeyParts} from '../types/placesDashboardsGeocodingCache.types';

const CACHE_PREFIX = 'geo:autocomplete';

// Single source of truth so logically-equal queries hit the same entry.
export function normalizeQuery(s: string): string {
    return s
        .normalize('NFKD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .trim()
        .replace(/\s+/g, ' ');
}

export function buildCacheKey(parts: CacheKeyParts): string {
    const bias = parts.biasCountryCode?.toUpperCase() ?? '_';
    return `${CACHE_PREFIX}:${bias}:${parts.limit}:${normalizeQuery(parts.query)}`;
}
