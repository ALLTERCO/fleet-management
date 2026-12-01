import {Injectable} from '@nestjs/common';

import {coordinateCacheKey} from '../../utils/placesDashboardsReverseGeocoder.util';
import {GeocodingCache} from './geocodingCache';
import {NominatimClient} from './nominatimClient';
import {tryAcquireNominatimSlot} from './nominatimGate';

import type {GeocodeCandidate} from '@contracts/location';
import type {ReverseGeocodeRequest} from '../../types/placesDashboardsReverseGeocoder.types';

interface ReverseGeocodeResult {
    candidate: GeocodeCandidate | null;
    source: 'cache' | 'nominatim' | 'unavailable';
}

/** Coordinates to one place, as the location component asks. */
interface ReverseGeocoding {
    reverseGeocode(
        request: ReverseGeocodeRequest
    ): Promise<ReverseGeocodeResult>;
}

/** Coordinates to one place: the Fleet cache first, then Nominatim within the shared rate limit. */
@Injectable()
export class ReverseGeocoder implements ReverseGeocoding {
    public constructor(
        private readonly cache: GeocodingCache,
        private readonly nominatim: NominatimClient
    ) {}

    public async reverseGeocode(
        request: ReverseGeocodeRequest
    ): Promise<ReverseGeocodeResult> {
        const key = coordinateCacheKey(request);
        const cached = await this.cache.readCache(key);
        if (cached.kind === 'hit') {
            return {candidate: cached.candidates[0] ?? null, source: 'cache'};
        }
        if (cached.kind === 'negative') {
            return {candidate: null, source: 'unavailable'};
        }
        if (!(await tryAcquireNominatimSlot())) {
            return {candidate: null, source: 'unavailable'};
        }
        const candidate = await this.nominatim.reverseGeocodeNominatim(
            request.lat,
            request.lng,
            request.language
        );
        if (!candidate) {
            await this.cache.writeNegative(key);
            return {candidate: null, source: 'unavailable'};
        }
        await this.cache.writePositive(key, [candidate]);
        return {candidate, source: 'nominatim'};
    }
}
