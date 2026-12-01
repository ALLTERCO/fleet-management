// The types other modules see from identity-access's facade and ports. Types only; no runtime code.

/** The id of one resource: numeric rows or string ids such as a shellyID. */
export type ResourceId = string | number;

/** One resource an authorization check is about. */
export interface ResourceRef {
    type: string;
    id?: ResourceId;
    orgId?: string;
    ownerId?: string;
    dashboardId?: ResourceId;
    locationId?: number;
    locationIds?: number[];
    deviceGroupIds?: number[];
    tags?: string[];
    pluginKey?: string;
}

/** Membership questions about the org: group and place membership of a device. */
export interface OrgMembershipIndex {
    /** In the group. */
    deviceInGroup(shellyId: string, groupId: number): boolean;
    /** Every place the device is in: its own and its groups', with all above them. */
    deviceLocations(shellyId: string): ReadonlySet<number>;
}

export type ScopeFilterKind = 'unrestricted' | 'deny_all' | 'ids';

/** Which resources of one type a sender may read. */
export interface ScopeFilter {
    kind: ScopeFilterKind;
    resourceType: string;
    ids?: ResourceId[];
    reason?: string;
}

export type AuthzDecisionReason =
    | 'allowed'
    | 'missing_sender'
    | 'missing_resource'
    | 'resource_resolution_failed'
    | 'unsupported_resource'
    | 'unsupported_action'
    | 'denied';

/** The answer to one authorization check. */
export interface AuthzDecision {
    allowed: boolean;
    reason: AuthzDecisionReason;
    action?: string;
    resource?: ResourceRef;
    scopeFilter?: ScopeFilter;
    explanation: string;
}

/** SQL pushdown allowlists per resource kind: null is unrestricted, [] denies all, else the exact readable ids. */
export interface ReadableResourceAllowlists {
    devices: string[] | null;
    locations: number[] | null;
    groups: number[] | null;
    tags: number[] | null;
}

/** The audit event types identity-access writes. */
export type IdentityAuditEventType =
    | 'login'
    | 'rpc'
    | 'policy_default_change'
    | 'webhook_failure'
    | 'authz_grant_revoked';

/** One audit row as identity-access passes it. */
export interface IdentityAuditEntry {
    eventType: IdentityAuditEventType;
    username?: string;
    actorUserId?: string;
    providerSupport?: boolean;
    method?: string;
    params?: unknown;
    success?: boolean;
    errorMessage?: string;
    organizationId?: string;
    ipAddress?: string;
}

/** One login as identity-access passes it. */
export interface IdentityLoginAuditInput {
    username: string;
    actorUserId?: string;
    providerSupport?: boolean;
    ipAddress?: string;
    success?: boolean;
    errorMessage?: string;
    organizationId?: string;
}

/** One RPC call as identity-access passes it. */
export interface IdentityRpcAuditInput {
    username?: string;
    actorUserId?: string;
    providerSupport?: boolean;
    method: string;
    params?: unknown;
    success?: boolean;
    errorMessage?: string;
    organizationId?: string;
    ipAddress?: string;
}

/** An upload ticket for a profile picture. */
export interface IdentityUploadTicket {
    uploadTicket: string;
    expiresAt: string;
}

/** A device identity-access sends RPCs to. */
export interface IdentityDevice {
    sendRPC(method: string, params?: unknown): Promise<unknown>;
}

/** Options for reloading saved devices. */
export interface IdentityLoadSavedDevicesOptions {
    skipRegistered?: boolean;
    orgId?: string;
}

/** The fields of an organization profile that identity-access reads. */
export interface IdentityOrganizationProfile {
    name?: string | null;
    displayName?: string | null;
}

/** The organization a provider write runs for, inside its activity record. */
export interface IdentityOrganizationActivity {
    organizationId: string;
    kind: 'provider';
}
