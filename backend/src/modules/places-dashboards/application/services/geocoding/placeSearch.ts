// Local-first, then cache, then Nominatim

import {Injectable} from '@nestjs/common';
import {incrementLabeledCounter} from '@platform/observability/Observability';

import {buildCacheKey} from '../../utils/placesDashboardsGeocodingCache.util';
import {localHitIsStrong} from '../../utils/placesDashboardsPlaceSearch.util';
import {GeoReference} from './geocoding';
import {GeocodingCache} from './geocodingCache';
import {NominatimClient} from './nominatimClient';
import {tryAcquireNominatimSlot} from './nominatimGate';

import type {GeocodeCandidate, GeocodeSource} from '@contracts/location';
import type {SearchPlacesRequest} from '../../types/placesDashboardsPlaceSearch.types';

interface SearchPlacesResult {
    candidates: GeocodeCandidate[];
    source: GeocodeSource;
}

/** Place search, as the location component and the geo backfill ask. */
interface PlaceSearching {
    searchPlaces(req: SearchPlacesRequest): Promise<SearchPlacesResult>;
}

/** Place search: the local index first, then the Fleet cache, then Nominatim. */
@Injectable()
export class PlaceSearch implements PlaceSearching {
    public constructor(
        private readonly geoReference: GeoReference,
        private readonly cache: GeocodingCache,
        private readonly nominatim: NominatimClient
    ) {}

    public async searchPlaces(
        req: SearchPlacesRequest
    ): Promise<SearchPlacesResult> {
        const local = await this.geoReference.searchPlacesLocal(req);
        // The local index is city-only; street precision must reach Nominatim.
        if (req.precision !== 'street' && localHitIsStrong(local)) {
            return PlaceSearch.recordResult(local, 'local');
        }
        return await this.searchPlacesOnlineWithFallback(req, local);
    }

    private async searchPlacesOnlineWithFallback(
        req: SearchPlacesRequest,
        weakLocal: GeocodeCandidate[]
    ): Promise<SearchPlacesResult> {
        const limit = req.limit ?? 5;
        const cacheKey = buildCacheKey({
            query: req.query,
            biasCountryCode: req.biasCountryCode ?? null,
            limit
        });
        const cached = await this.cache.readCache(cacheKey);
        if (cached.kind === 'hit')
            return PlaceSearch.recordResult(cached.candidates, 'cache');
        if (cached.kind === 'negative')
            return PlaceSearch.recordResult(weakLocal, 'local-weak');
        return await this.callNominatimOrFallback(req, weakLocal, cacheKey);
    }

    private async callNominatimOrFallback(
        req: SearchPlacesRequest,
        weakLocal: GeocodeCandidate[],
        cacheKey: string
    ): Promise<SearchPlacesResult> {
        const slotAcquired = await tryAcquireNominatimSlot();
        if (!slotAcquired)
            return PlaceSearch.recordResult(weakLocal, 'local-weak');
        const remote = await this.nominatim.searchPlacesNominatim({
            query: req.query,
            biasCountryCode: req.biasCountryCode ?? null,
            limit: req.limit ?? 5
        });
        if (remote.length === 0) {
            await this.cache.writeNegative(cacheKey);
            return PlaceSearch.recordResult(weakLocal, 'local-weak');
        }
        await this.cache.writePositive(cacheKey, remote);
        return PlaceSearch.recordResult(remote, 'nominatim');
    }

    private static recordResult(
        candidates: GeocodeCandidate[],
        source: GeocodeSource
    ): SearchPlacesResult {
        incrementLabeledCounter('geo_search_total', {result: source});
        return {candidates, source};
    }
}
