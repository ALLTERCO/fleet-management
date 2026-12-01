import * as EmailAssets from '../../modules/alerts-notifications/application/services/delivery/emailAssets';
import {PlacesDashboardsEmailAssets} from '../../modules/places-dashboards/public/ports/placesDashboards.emailAssets.port';

import type {
    EmailAssetBytes,
    EmailAssetInsertParams,
    EmailAssetInsertResult,
    EmailAssetList,
    EmailAssetMetadata
} from '../../modules/places-dashboards/public/types/placesDashboards.emailAssets.types';

/** places-dashboards' email-assets port over alerts-notifications' email asset store. */
export class PlacesDashboardsEmailAssetsAdapter
    implements PlacesDashboardsEmailAssets
{
    public isAllowedContentType(mime: string): boolean {
        return EmailAssets.isAllowedContentType(mime);
    }

    public insertAsset(
        params: EmailAssetInsertParams
    ): Promise<EmailAssetInsertResult> {
        return EmailAssets.insertAsset(params);
    }

    public listAssets(
        organizationId: string,
        limit?: number,
        offset?: number
    ): Promise<EmailAssetList> {
        return EmailAssets.listAssets(organizationId, limit, offset);
    }

    public getAssetMetadata(
        organizationId: string,
        id: number
    ): Promise<EmailAssetMetadata | undefined> {
        return EmailAssets.getAssetMetadata(organizationId, id);
    }

    public getAssetBytes(
        organizationId: string,
        id: number
    ): Promise<EmailAssetBytes | undefined> {
        return EmailAssets.getAssetBytes(organizationId, id);
    }

    public deleteAsset(organizationId: string, id: number): Promise<boolean> {
        return EmailAssets.deleteAsset(organizationId, id);
    }
}
