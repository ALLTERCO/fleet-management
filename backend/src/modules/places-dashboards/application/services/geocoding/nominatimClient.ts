// Public Nominatim adapter. Returns [] on any failure.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';

import {parseNominatimResponse} from '../../utils/placesDashboardsNominatimClient.util';

import type {GeocodeCandidate} from '@contracts/location';

interface NominatimQuery {
    query: string;
    biasCountryCode?: string | null;
    limit?: number;
}

/** The Nominatim calls place search and reverse geocoding make. */
interface NominatimLookup {
    searchPlacesNominatim(q: NominatimQuery): Promise<GeocodeCandidate[]>;
    reverseGeocodeNominatim(
        lat: number,
        lng: number,
        language?: string
    ): Promise<GeocodeCandidate | null>;
}

/** The public Nominatim calls: forward search and reverse lookup. */
@Injectable()
export class NominatimClient implements NominatimLookup {
    private readonly logger = getLogger('geocoding');

    public async searchPlacesNominatim(
        q: NominatimQuery
    ): Promise<GeocodeCandidate[]> {
        const url = NominatimClient.buildNominatimUrl(q);
        const response = await this.fetchWithTimeout(
            url,
            tuning.geocoding.nominatimTimeoutMs
        );
        if (!Array.isArray(response)) return [];
        return parseNominatimResponse(response);
    }

    public async reverseGeocodeNominatim(
        lat: number,
        lng: number,
        language?: string
    ): Promise<GeocodeCandidate | null> {
        const params = new URLSearchParams({
            lat: String(lat),
            lon: String(lng),
            format: 'jsonv2',
            addressdetails: '1',
            zoom: '18'
        });
        if (language) params.set('accept-language', language);
        const response = await this.fetchWithTimeout(
            `${tuning.geocoding.nominatimUrl}/reverse?${params.toString()}`,
            tuning.geocoding.nominatimTimeoutMs
        );
        return response &&
            typeof response === 'object' &&
            !Array.isArray(response)
            ? (parseNominatimResponse([response])[0] ?? null)
            : null;
    }

    private async fetchWithTimeout(
        url: string,
        timeoutMs: number
    ): Promise<unknown | null> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(url, {
                signal: controller.signal,
                headers: {'User-Agent': tuning.geocoding.nominatimUserAgent}
            });
            return await NominatimClient.handleNominatimResponse(res);
        } catch (err) {
            this.recordNominatimFailure(err, url);
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    private recordNominatimFailure(err: unknown, url: string): void {
        const outcome =
            err instanceof Error && err.name === 'AbortError'
                ? 'timeout'
                : 'error';
        incrementLabeledCounter('geo_nominatim_calls_total', {
            outcome
        });
        this.logger.warn('nominatim call failed url=%s', url, {err});
    }

    private static buildNominatimUrl(q: NominatimQuery): string {
        const params = new URLSearchParams({
            q: q.query,
            format: 'jsonv2',
            limit: String(q.limit ?? 5),
            addressdetails: '1'
        });
        if (q.biasCountryCode) {
            params.set('countrycodes', q.biasCountryCode.toLowerCase());
        }
        return `${tuning.geocoding.nominatimUrl}/search?${params.toString()}`;
    }

    private static async handleNominatimResponse(
        res: Response
    ): Promise<unknown | null> {
        if (res.status === 429) {
            incrementLabeledCounter('geo_nominatim_calls_total', {
                outcome: 'rate_limited'
            });
            return null;
        }
        if (!res.ok) {
            incrementLabeledCounter('geo_nominatim_calls_total', {
                outcome: 'error'
            });
            return null;
        }
        incrementLabeledCounter('geo_nominatim_calls_total', {
            outcome: 'success'
        });
        return await res.json();
    }
}
