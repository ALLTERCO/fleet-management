import type {GeocodeCandidate} from '@contracts/location';
import type {RawNominatimEntry} from '../types/placesDashboardsNominatimClient.types';

export function parseNominatimResponse(raw: unknown[]): GeocodeCandidate[] {
    const out: GeocodeCandidate[] = [];
    for (const item of raw) {
        const candidate = parseNominatimEntry(item);
        if (candidate !== null) out.push(candidate);
    }
    return out;
}

function parseNominatimEntry(item: unknown): GeocodeCandidate | null {
    if (typeof item !== 'object' || item === null) return null;
    const e = item as RawNominatimEntry;
    const lat = parseCoord(e.lat);
    const lng = parseCoord(e.lon);
    if (lat === null || lng === null) return null;
    const countryCode = e.address?.country_code?.toUpperCase() ?? '';
    if (countryCode.length !== 2) return null;
    return {
        kind: classifyNominatimKind(e),
        name: e.name ?? e.display_name ?? 'unknown',
        countryCode,
        countryName: e.address?.country,
        adminName: e.address?.state ?? e.address?.region,
        city: e.address?.city ?? e.address?.town ?? e.address?.village,
        streetName: e.address?.road,
        houseNumber: e.address?.house_number,
        postalCode: e.address?.postcode,
        lat,
        lng,
        weight: Math.round((e.importance ?? 0) * 1_000_000),
        score: e.importance ?? 0.5
    };
}

function parseCoord(raw: string | undefined): number | null {
    if (typeof raw !== 'string') return null;
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) ? n : null;
}

function classifyNominatimKind(e: RawNominatimEntry): GeocodeCandidate['kind'] {
    const t = e.addresstype ?? e.type ?? '';
    if (t === 'country') return 'country';
    if (t === 'state' || t === 'region' || t === 'administrative')
        return 'admin';
    // A road, a building, or any result carrying a house number is street-level.
    if (
        t === 'road' ||
        t === 'house' ||
        t === 'building' ||
        e.address?.house_number
    )
        return 'street';
    return 'city';
}
