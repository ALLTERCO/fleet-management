// What devices' RPC components ask the modules above it while a request runs:
// the image asset check (places-dashboards), the device relationship reads
// (operations) and the Node-RED service call check (automation). Not a Nest
// token: app wiring fills devices' internal slot with it before boot.
import type {
    DeviceRelationshipsQueryResponse,
    DeviceRelationshipsResponse
} from '../../../../types/api/device';
import type {
    DevicesNodeRedSender,
    DevicesNodeRedServiceCall,
    DevicesRelationshipsGetInput,
    DevicesRelationshipsQueryInput
} from '../types/devices.requestChecks.types';

/** places-dashboards', operations' and automation's request-time checks for devices. */
export abstract class DevicesRequestChecks {
    /** Rejects when the image asset is not the organization's; a null or undefined id passes. */
    public abstract assertAssetBelongsToOrg(
        organizationId: string,
        assetId: string | null | undefined
    ): Promise<void>;

    public abstract getDeviceRelationships(
        input: DevicesRelationshipsGetInput
    ): Promise<DeviceRelationshipsResponse>;

    public abstract queryDeviceRelationships(
        input: DevicesRelationshipsQueryInput
    ): Promise<DeviceRelationshipsQueryResponse>;

    /** Throws when the caller is the Node-RED service account and the call is denied. Sync. */
    public abstract assertNodeRedServiceMayCall(
        sender: DevicesNodeRedSender,
        call: DevicesNodeRedServiceCall
    ): void;
}
