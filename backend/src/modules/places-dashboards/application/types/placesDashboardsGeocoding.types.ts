export interface PlaceRow {
    kind: 'country' | 'admin' | 'city';
    geonameid: number | null;
    name: string;
    asciiname: string;
    country_code: string;
    country_name: string;
    admin_code: string | null;
    admin_name: string | null;
    lat: number;
    lng: number;
    timezone: string | null;
    weight: string;
    score: number;
}
