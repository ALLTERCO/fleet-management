// Redis KV cache for geocoder responses. Cross-tenant (reference data).

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    incrementCounter,
    incrementLabeledCounter
} from '@platform/observability/Observability';
import {kv} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {PLACES_METRIC} from '../../types/placesDashboardsMetrics.types';

import type {GeocodeCandidate} from '@contracts/location';

const NEGATIVE_SENTINEL = '__NEG__';

type CacheRead =
    | {kind: 'miss'}
    | {kind: 'negative'}
    | {kind: 'hit'; candidates: GeocodeCandidate[]};

/** The geocoder result cache place search and reverse geocoding read and fill. */
interface GeocoderResultCache {
    readCache(key: string): Promise<CacheRead>;
    writePositive(key: string, candidates: GeocodeCandidate[]): Promise<void>;
    writeNegative(key: string): Promise<void>;
}

/** The geocoder response cache in the shared KV store, with negative entries for confirmed misses. */
@Injectable()
export class GeocodingCache implements GeocoderResultCache {
    private readonly logger = getLogger('geocoding');

    public async readCache(key: string): Promise<CacheRead> {
        const raw = await this.readCacheRaw(key);
        if (raw === null) {
            GeocodingCache.recordCacheMetric('miss');
            return {kind: 'miss'};
        }
        if (raw === NEGATIVE_SENTINEL) {
            GeocodingCache.recordCacheMetric('negative');
            return {kind: 'negative'};
        }
        const parsed = this.parseCachedCandidates(raw);
        if (parsed === null) {
            // Corrupted entry — log + treat as miss; next write replaces it.
            this.logger.warn('cache entry was not parseable; treating as miss');
            GeocodingCache.recordCacheMetric('miss');
            return {kind: 'miss'};
        }
        GeocodingCache.recordCacheMetric('hit');
        return {kind: 'hit', candidates: parsed};
    }

    private async readCacheRaw(key: string): Promise<string | null> {
        try {
            return await kv.get(key);
        } catch (err) {
            this.logger.warn('cache read failed', {err});
            return null;
        }
    }

    private parseCachedCandidates(raw: string): GeocodeCandidate[] | null {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed)
                ? (parsed as GeocodeCandidate[])
                : null;
        } catch (err) {
            // Corrupt cached row — log + count so ops sees recurring poison keys.
            incrementCounter(PLACES_METRIC.geoCacheParseErrors);
            this.logger.debug('cache parse failed', {err});
            return null;
        }
    }

    public async writePositive(
        key: string,
        candidates: GeocodeCandidate[]
    ): Promise<void> {
        await this.writeCache(
            key,
            JSON.stringify(candidates),
            tuning.geocoding.cachePositiveTtlSec
        );
    }

    public async writeNegative(key: string): Promise<void> {
        await this.writeCache(
            key,
            NEGATIVE_SENTINEL,
            tuning.geocoding.cacheNegativeTtlSec
        );
    }

    private async writeCache(
        key: string,
        value: string,
        ttlSec: number
    ): Promise<void> {
        try {
            await kv.set(key, value, ttlSec);
        } catch (err) {
            this.logger.warn('cache write failed', {err});
        }
    }

    private static recordCacheMetric(
        result: 'hit' | 'miss' | 'negative'
    ): void {
        incrementLabeledCounter('geo_cache_hits_total', {result});
    }
}
