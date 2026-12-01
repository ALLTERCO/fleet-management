// The slot behind places-dashboards' export-ownership port; app wiring fills it before boot.
import type {PlacesDashboardsExportOwnership} from '../../../public/ports/placesDashboards.exportOwnership.port';

// One slot, filled by app wiring before boot.
const slot: {exportOwnership?: PlacesDashboardsExportOwnership} = {};

export function setPlacesDashboardsExportOwnership(
    exportOwnership: PlacesDashboardsExportOwnership | undefined
): void {
    slot.exportOwnership = exportOwnership;
}

/** True when the user owns the export file; rejects while unset, so a download is refused. */
export function isExportOwner(
    filename: string,
    userId: string,
    organizationId?: string
): Promise<boolean> {
    return slot.exportOwnership
        ? slot.exportOwnership.isExportOwner(filename, userId, organizationId)
        : Promise.reject(
              new Error('Places-dashboards export ownership port is not wired')
          );
}
