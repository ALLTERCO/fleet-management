import * as ExportHandler from '../../modules/energy/application/services/energy/exportHandler';
import {PlacesDashboardsExportOwnership} from '../../modules/places-dashboards/public/ports/placesDashboards.exportOwnership.port';

/** places-dashboards' export-ownership port over energy's export owner binding. */
export class PlacesDashboardsExportOwnershipAdapter
    implements PlacesDashboardsExportOwnership
{
    public isExportOwner(
        filename: string,
        userId: string,
        organizationId?: string
    ): Promise<boolean> {
        return ExportHandler.isExportOwner(filename, userId, organizationId);
    }
}
