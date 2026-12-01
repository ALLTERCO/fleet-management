// The slot behind virtual-devices' visual-assets port; app wiring fills it before boot.

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {VirtualDevicesVisualAssets} from '../../../public/ports/virtualDevices.visualAssets.port';
import type {
    VisualAssetQueryRows,
    VisualAssetUploadTicketPayload,
    VisualAssetUploadTicketResponse
} from '../../../public/types/virtualDevices.visualAssets.types';

// One slot, filled by app wiring before boot.
const slot: {assets?: VirtualDevicesVisualAssets} = {};

export function setVirtualDevicesVisualAssets(
    assets: VirtualDevicesVisualAssets | undefined
): void {
    slot.assets = assets;
}

/** Places-dashboards' asset ownership check; rejects while unset. */
export function assertAssetBelongsToOrg(
    organizationId: string,
    assetId: string | null | undefined,
    queryRows?: VisualAssetQueryRows
): Promise<void> {
    return slot.assets
        ? slot.assets.assertAssetBelongsToOrg(
              organizationId,
              assetId,
              queryRows
          )
        : Promise.reject(
              new Error('Virtual devices visual assets port is not wired')
          );
}

/** Issues a visual_asset upload ticket through places-dashboards; rejects while unset. */
export function issueVisualAssetUploadTicket(
    sender: Caller,
    payload: VisualAssetUploadTicketPayload
): Promise<VisualAssetUploadTicketResponse> {
    return slot.assets
        ? slot.assets.issueVisualAssetUploadTicket(sender, payload)
        : Promise.reject(
              new Error('Virtual devices visual assets port is not wired')
          );
}
