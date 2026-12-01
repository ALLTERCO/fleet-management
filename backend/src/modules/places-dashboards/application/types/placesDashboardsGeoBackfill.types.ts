export interface BackfillRequest {
    organizationId: string;
    batchSize: number;
    forceRefresh: boolean;
}

export interface PendingLocation {
    id: number;
    name: string;
    country_code: string | null;
    region: string | null;
    city: string | null;
}
