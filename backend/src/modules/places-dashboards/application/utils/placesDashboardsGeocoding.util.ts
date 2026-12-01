import type {GeocodeCandidate} from '@contracts/location';
import type {PlaceRow} from '../types/placesDashboardsGeocoding.types';

export const LOCAL_CONFIDENCE_MIN = 0.5;

export function toCandidate(row: PlaceRow): GeocodeCandidate {
    const out: GeocodeCandidate = {
        kind: row.kind,
        name: row.name,
        asciiname: row.asciiname,
        countryCode: row.country_code,
        countryName: row.country_name,
        lat: row.lat,
        lng: row.lng,
        weight: Number(row.weight),
        score: row.score
    };
    if (row.geonameid !== null) out.geonameid = row.geonameid;
    if (row.admin_code !== null) out.adminCode = row.admin_code;
    if (row.admin_name !== null) out.adminName = row.admin_name;
    if (row.timezone !== null) out.timezone = row.timezone;
    return out;
}
