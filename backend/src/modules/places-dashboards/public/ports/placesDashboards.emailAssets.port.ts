// What email asset uploads and routes ask the email asset store for; app fills the slot
import type {
    EmailAssetBytes,
    EmailAssetInsertParams,
    EmailAssetInsertResult,
    EmailAssetList,
    EmailAssetMetadata
} from '../types/placesDashboards.emailAssets.types';

/** The email asset store places-dashboards forwards to. */
export abstract class PlacesDashboardsEmailAssets {
    /** Whether an email asset may have this content type. */
    public abstract isAllowedContentType(mime: string): boolean;

    /** Stores an asset (deduped by hash, within the organization quota). */
    public abstract insertAsset(
        params: EmailAssetInsertParams
    ): Promise<EmailAssetInsertResult>;

    /** One page of the organization's assets. */
    public abstract listAssets(
        organizationId: string,
        limit?: number,
        offset?: number
    ): Promise<EmailAssetList>;

    /** An asset's metadata, or undefined when the organization has no such asset. */
    public abstract getAssetMetadata(
        organizationId: string,
        id: number
    ): Promise<EmailAssetMetadata | undefined>;

    /** An asset's bytes, or undefined when the organization has no such asset. */
    public abstract getAssetBytes(
        organizationId: string,
        id: number
    ): Promise<EmailAssetBytes | undefined>;

    /** Removes an asset; true when one was removed. */
    public abstract deleteAsset(
        organizationId: string,
        id: number
    ): Promise<boolean>;
}
