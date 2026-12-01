// The slot behind places-dashboards' email-assets port; app wiring fills it before boot.

import {NOT_WIRED} from '../../utils/placesDashboardsEmailAssetsSlot.util';

import type {PlacesDashboardsEmailAssets} from '../../../public/ports/placesDashboards.emailAssets.port';
import type {
    EmailAssetBytes,
    EmailAssetInsertParams,
    EmailAssetInsertResult,
    EmailAssetList,
    EmailAssetMetadata
} from '../../../public/types/placesDashboards.emailAssets.types';

// One slot, filled by app wiring before boot.
const slot: {assets?: PlacesDashboardsEmailAssets} = {};

export function setPlacesDashboardsEmailAssets(
    assets: PlacesDashboardsEmailAssets | undefined
): void {
    slot.assets = assets;
}

/** Whether an email asset may have this content type; throws while unset. */
export function isAllowedContentType(mime: string): boolean {
    if (!slot.assets) throw new Error(NOT_WIRED);
    return slot.assets.isAllowedContentType(mime);
}

/** Stores an email asset; rejects while unset. */
export function insertAsset(
    params: EmailAssetInsertParams
): Promise<EmailAssetInsertResult> {
    return slot.assets
        ? slot.assets.insertAsset(params)
        : Promise.reject(new Error(NOT_WIRED));
}

/** One page of the organization's email assets; rejects while unset. */
export function listAssets(
    organizationId: string,
    limit?: number,
    offset?: number
): Promise<EmailAssetList> {
    return slot.assets
        ? slot.assets.listAssets(organizationId, limit, offset)
        : Promise.reject(new Error(NOT_WIRED));
}

/** An email asset's metadata; rejects while unset. */
export function getAssetMetadata(
    organizationId: string,
    id: number
): Promise<EmailAssetMetadata | undefined> {
    return slot.assets
        ? slot.assets.getAssetMetadata(organizationId, id)
        : Promise.reject(new Error(NOT_WIRED));
}

/** An email asset's bytes; rejects while unset. */
export function getAssetBytes(
    organizationId: string,
    id: number
): Promise<EmailAssetBytes | undefined> {
    return slot.assets
        ? slot.assets.getAssetBytes(organizationId, id)
        : Promise.reject(new Error(NOT_WIRED));
}

/** Removes an email asset; rejects while unset. */
export function deleteAsset(
    organizationId: string,
    id: number
): Promise<boolean> {
    return slot.assets
        ? slot.assets.deleteAsset(organizationId, id)
        : Promise.reject(new Error(NOT_WIRED));
}
