// Shapes of devices' request-checks port: what a device relationship read
// hands to the module that answers it, and the Node-RED call it checks.
import type {
    DeviceRelationshipsGetParams,
    DeviceRelationshipsQueryParams
} from '../../../../types/api/device';

/** What the signed-in user may read, as the relationship reads need it. */
export interface DevicesRelationshipPermissions {
    alertsRead: boolean;
    accessGrantsRead: boolean;
    actionsRead: boolean;
    /** May open Node-RED: automation:update and the org lock. */
    automationsManage: boolean;
    dashboardsRead: boolean;
    notificationsRead: boolean;
    operationsRead: DevicesRelationshipOperationPermissions;
    reportsRead: boolean;
    securityStateRead: boolean;
}

/** Which operations records of a device the user may read. */
export interface DevicesRelationshipOperationPermissions {
    backupRead: boolean;
    certificateRead: boolean;
    credentialRead: boolean;
    firmwareRead: boolean;
}

/** The ids of groups, locations and tags the user may read; null means all. */
export interface DevicesRelationshipReadableResources {
    groups: number[] | null;
    locations: number[] | null;
    tags: number[] | null;
}

interface DevicesRelationshipsInputBase {
    organizationId: string | undefined;
    permissions: DevicesRelationshipPermissions;
    filterAccessibleDevices?: (
        externalIds: readonly string[]
    ) => Promise<Set<string>>;
    readableResources?: DevicesRelationshipReadableResources;
}

export interface DevicesRelationshipsGetInput
    extends DevicesRelationshipsInputBase {
    params: DeviceRelationshipsGetParams;
}

export interface DevicesRelationshipsQueryInput
    extends DevicesRelationshipsInputBase {
    params: DeviceRelationshipsQueryParams;
}

/** The caller of a Node-RED service call, as far as the check tells it apart. */
export interface DevicesNodeRedSender {
    getUser(): {username?: string} | undefined;
    getPrincipalType(): string;
}

/** One RPC call a Node-RED flow asks to run: the method name and its params. */
export interface DevicesNodeRedServiceCall {
    method: string;
    params: unknown;
}
