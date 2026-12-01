// What virtual-devices asks places-dashboards for: the visual-asset ownership
// check. Not a Nest token: app wiring fills virtual-devices' internal slot
// with it before boot.
import type {Caller} from '../../../../platform/rpc/Caller';
import type {
    VisualAssetQueryRows,
    VisualAssetUploadTicketPayload,
    VisualAssetUploadTicketResponse
} from '../types/virtualDevices.visualAssets.types';

/** The visual-asset check virtual-devices forwards to places-dashboards. */
export abstract class VirtualDevicesVisualAssets {
    /** Resolves when the asset is absent or belongs to the organization; rejects with ResourceNotFound otherwise. */
    public abstract assertAssetBelongsToOrg(
        organizationId: string,
        assetId: string | null | undefined,
        queryRows?: VisualAssetQueryRows
    ): Promise<void>;

    /** Issues a visual_asset upload ticket for the sender and the resource. */
    public abstract issueVisualAssetUploadTicket(
        sender: Caller,
        payload: VisualAssetUploadTicketPayload
    ): Promise<VisualAssetUploadTicketResponse>;
}
