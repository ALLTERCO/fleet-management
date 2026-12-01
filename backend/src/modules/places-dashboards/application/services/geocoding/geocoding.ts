// Local place search against geo.* (GeoNames). Owns SQL + ranking only.

import {Injectable} from '@nestjs/common';
import {queryRows} from '@platform/database/PostgresProvider';
import {registerModule} from '@platform/observability/Observability';

import {toCandidate} from '../../utils/placesDashboardsGeocoding.util';

import type {
    CountryEntry,
    GeocodeCandidate,
    RegionEntry
} from '@contracts/location';
import type {PlaceRow} from '../../types/placesDashboardsGeocoding.types';

// Trigram floor narrows the index lookup; confidence floor gates fallback.
const LOCAL_TRIGRAM_FLOOR = 0.3;

interface LocalSearchOptions {
    query: string;
    biasCountryCode?: string | null;
    limit?: number;
}

interface CountryRow {
    iso2: string;
    iso3: string;
    name: string;
    continent: string;
    capital: string | null;
    lat: number | null;
    lng: number | null;
}

interface RegionRow {
    code: string;
    country_code: string;
    name: string;
    lat: number;
    lng: number;
}

/** What the place search, the geography chain and the location component read from the geo reference data. */
interface GeoReferenceData {
    searchPlacesLocal(opts: LocalSearchOptions): Promise<GeocodeCandidate[]>;
    loadCountries(): Promise<CountryEntry[]>;
    loadRegionsByCountry(): Promise<Map<string, RegionEntry[]>>;
    cachedCountries(): CountryEntry[] | null;
    cachedRegionsFor(countryCode: string): RegionEntry[] | null;
    primeGeoCaches(): Promise<void>;
}

/** The geo reference data: local place search and the in-process country and region caches. */
@Injectable()
export class GeoReference implements GeoReferenceData {
    // Reference data refreshes per deploy; cache it in-process.
    private countriesCache: CountryEntry[] | null = null;
    private regionsByCountry: Map<string, RegionEntry[]> | null = null;

    public constructor() {
        registerModule('geo', {
            stats: () => ({
                countriesCached: this.countriesCache?.length ?? 0,
                regionCountries: this.regionsByCountry?.size ?? 0,
                primed:
                    this.countriesCache !== null &&
                    this.regionsByCountry !== null
                        ? 1
                        : 0
            }),
            topology: {
                role: 'external',
                cluster: 'services',
                zone: 'external_systems',
                downstreams: ['dbPool'],
                label: 'Geocoding',
                description: 'Country/region lookup',
                route: '/monitoring/services'
            }
        });
    }

    public async searchPlacesLocal(
        opts: LocalSearchOptions
    ): Promise<GeocodeCandidate[]> {
        const limit = opts.limit ?? 5;
        const rows = await queryRows<PlaceRow>(
            `WITH scored AS (
             SELECT p.kind, p.geonameid, p.name, p.asciiname,
                    p.country_code, p.admin_code, p.lat, p.lng,
                    p.timezone, p.weight,
                    similarity(p.asciiname, $1)
                    + CASE WHEN p.asciiname ILIKE $1 || '%' THEN 0.5 ELSE 0 END
                    AS score
               FROM geo.places p
              WHERE similarity(p.asciiname, $1) > $4
                AND ($2::char(2) IS NULL OR p.country_code = $2)
         )
         SELECT s.kind, s.geonameid, s.name, s.asciiname,
                s.country_code, cn.name AS country_name,
                s.admin_code, a1.name AS admin_name,
                s.lat, s.lng, s.timezone, s.weight, s.score
           FROM scored s
           JOIN geo.countries cn ON cn.iso2 = s.country_code
           LEFT JOIN geo.admin a1 ON a1.code = s.admin_code
          ORDER BY s.score + log(GREATEST(s.weight, 1)) / 20 DESC
          LIMIT $3`,
            [
                opts.query,
                opts.biasCountryCode ?? null,
                limit,
                LOCAL_TRIGRAM_FLOOR
            ]
        );
        return rows.map(toCandidate);
    }

    public async loadCountries(): Promise<CountryEntry[]> {
        const rows = await queryRows<CountryRow>(
            `SELECT iso2, iso3, name, continent, capital, lat, lng
           FROM geo.countries
          ORDER BY name`
        );
        return rows.map((r) => {
            const out: CountryEntry = {
                iso2: r.iso2,
                iso3: r.iso3,
                name: r.name,
                continent: r.continent
            };
            if (r.capital !== null) out.capital = r.capital;
            if (r.lat !== null) out.lat = r.lat;
            if (r.lng !== null) out.lng = r.lng;
            return out;
        });
    }

    public async loadRegionsByCountry(): Promise<Map<string, RegionEntry[]>> {
        const rows = await queryRows<RegionRow>(
            `SELECT code, country_code, name, lat, lng
           FROM geo.admin
          ORDER BY country_code, name`
        );
        const grouped = new Map<string, RegionEntry[]>();
        for (const r of rows) {
            const entry: RegionEntry = {
                code: r.code,
                countryCode: r.country_code,
                name: r.name,
                lat: r.lat,
                lng: r.lng
            };
            const list = grouped.get(r.country_code) ?? [];
            list.push(entry);
            grouped.set(r.country_code, list);
        }
        return grouped;
    }

    // null when not yet primed; caller decides whether to lazy-load.
    public cachedCountries(): CountryEntry[] | null {
        return this.countriesCache;
    }

    public cachedRegionsFor(countryCode: string): RegionEntry[] | null {
        return this.regionsByCountry?.get(countryCode.toUpperCase()) ?? null;
    }

    public async primeGeoCaches(): Promise<void> {
        const [countries, regions] = await Promise.all([
            this.loadCountries(),
            this.loadRegionsByCountry()
        ]);
        this.countriesCache = countries;
        this.regionsByCountry = regions;
    }

    public resetGeoCachesForTests(): void {
        this.countriesCache = null;
        this.regionsByCountry = null;
    }
}
