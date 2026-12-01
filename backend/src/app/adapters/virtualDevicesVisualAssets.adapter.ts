import * as assetRepository from '../../modules/places-dashboards/adapters/repositories/asset/assetRepository';
import {VirtualDevicesVisualAssets} from '../../modules/virtual-devices/virtual-devices.module';

import type {PlacesDashboardsFacade} from '../../modules/places-dashboards/public/facade/placesDashboards.facade';
import type {
    VisualAssetQueryRows,
    VisualAssetUploadTicketPayload,
    VisualAssetUploadTicketResponse
} from '../../modules/virtual-devices/public/types/virtualDevices.visualAssets.types';
import type {Caller} from '../../platform/rpc/Caller';

/** virtual-devices' visual-assets port over places-dashboards' asset repository. */
export class VirtualDevicesVisualAssetsAdapter
    implements VirtualDevicesVisualAssets
{
    public constructor(
        private readonly placesDashboards: () => Promise<PlacesDashboardsFacade>
    ) {}

    public async issueVisualAssetUploadTicket(
        sender: Caller,
        payload: VisualAssetUploadTicketPayload
    ): Promise<VisualAssetUploadTicketResponse> {
        const facade = await this.placesDashboards();
        return facade.uploadTicketResponse(
            await facade.issueUploadTicket({
                kind: 'visual_asset',
                user: facade.uploadTicketUserFromSender(sender),
                payload
            })
        );
    }

    public assertAssetBelongsToOrg(
        organizationId: string,
        assetId: string | null | undefined,
        queryRows?: VisualAssetQueryRows
    ): Promise<void> {
        return assetRepository.assertAssetBelongsToOrg(
            organizationId,
            assetId,
            queryRows
        );
    }
}
