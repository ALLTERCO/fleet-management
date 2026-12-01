// Plain device view places-dashboards hands to its live-load port.

/** A device's connectivity and latest status, as the fleet map sees it. */
export interface PlacesDashboardsLiveDevice {
    online: boolean;
    status: Record<string, unknown> | null | undefined;
}
