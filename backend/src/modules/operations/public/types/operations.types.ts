// operations' types other modules see (TARGET 6.4): the inputs of the device
// relationship reads and the permissions they carry.
import type {
    DeviceRelationshipsGetParams,
    DeviceRelationshipsQueryParams
} from '../../../../types/api/device';
import type {
    DevicesRelationshipOperationPermissions,
    DevicesRelationshipPermissions
} from '../../../devices/public/types/devices.requestChecks.types';

// The permissions shapes live in devices' public types (one home); operations
// keeps its names as aliases so its callers change nothing.
export type DeviceRelationshipPermissions = DevicesRelationshipPermissions;

export type DeviceRelationshipOperationPermissions =
    DevicesRelationshipOperationPermissions;

export interface RelationshipReadableResources {
    groups: number[] | null;
    locations: number[] | null;
    tags: number[] | null;
}

export interface DeviceRelationshipsInput {
    organizationId: string | undefined;
    params: DeviceRelationshipsGetParams;
    permissions: DeviceRelationshipPermissions;
    filterAccessibleDevices?: (
        externalIds: readonly string[]
    ) => Promise<Set<string>>;
    readableResources?: RelationshipReadableResources;
}

export interface DeviceRelationshipsQueryInput {
    organizationId: string | undefined;
    params: DeviceRelationshipsQueryParams;
    permissions: DeviceRelationshipPermissions;
    filterAccessibleDevices?: (
        externalIds: readonly string[]
    ) => Promise<Set<string>>;
    readableResources?: RelationshipReadableResources;
}
