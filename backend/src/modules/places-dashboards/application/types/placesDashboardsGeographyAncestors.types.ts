import type {LocationKind} from '@contracts/location';

export interface GeographyAddress {
    countryCode?: unknown;
    region?: unknown;
    city?: unknown;
}

export interface GeographyTarget {
    organizationId: string;
    id: number;
    kind: LocationKind;
    parentLocationId: number | null;
    address: GeographyAddress | null;
}

export interface CreatedAncestor {
    id: number;
    name: string;
}

export interface GeographyBackfillRequest {
    organizationId: string;
    batchSize: number;
    afterId: number;
}
