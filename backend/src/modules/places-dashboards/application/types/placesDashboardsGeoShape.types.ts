import type {LocationGeoSource} from '../utils/location/kindSchemas.utils';

export interface LocationGeoShape {
    lat: number;
    lng: number;
    source?: LocationGeoSource;
    matchedName?: string;
    geonameid?: number;
    verifiedAt?: string;
}
