export interface SearchPlacesRequest {
    query: string;
    biasCountryCode?: string | null;
    limit?: number;
    // 'street' skips the local city-only shortcut so a full address resolves to its exact poin
    precision?: 'place' | 'street';
}
