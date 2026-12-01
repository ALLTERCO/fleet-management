export interface RawNominatimEntry {
    osm_id?: number;
    place_id?: number;
    display_name?: string;
    name?: string;
    lat?: string;
    lon?: string;
    importance?: number;
    addresstype?: string;
    type?: string;
    address?: {
        country_code?: string;
        country?: string;
        state?: string;
        region?: string;
        city?: string;
        town?: string;
        village?: string;
        road?: string;
        house_number?: string;
        postcode?: string;
    };
}
