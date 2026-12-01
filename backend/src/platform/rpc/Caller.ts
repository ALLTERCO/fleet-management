import type {WebSocket} from 'ws';
import type {EffectiveShape as WireEffectiveShape} from '../../types/api/authz';
import type {AuthzAction} from '../../types/api/authzCatalog';
import type {ComponentName, CrudOperation} from '../../types/api/permissions';
import type {
    AccessibleReach,
    ComponentPermissionRequest,
    ScopeAllOptions,
    StatementGrantQuery
} from './reach';
import type {AccessProvenance, DenyReach, PrincipalType, Scope} from './types';

/**
 * Who is calling and what they may do: the identity facts and permission
 * questions that RPC handlers, components and services ask of a caller.
 * CommandSender is the implementation.
 */
export interface Caller {
    // Identity
    getPrincipalType(): PrincipalType;
    isMfaPresent(): boolean;
    isTenantPinned(): boolean;
    getSourceIp(): string | undefined;
    getUser():
        | {username?: string; displayName?: string; userId?: string}
        | undefined;
    getCredentialId(): string | undefined;
    getEmail(): {address: string; verified?: boolean} | undefined;
    getUserId(): string | undefined;
    isAuthenticated(): boolean;
    getOrganizationId(): string | undefined;
    isTrusted(): boolean;
    getGroup(): string;
    getRoles(): readonly string[];
    getPermissions(): readonly string[];
    getSocket(): WebSocket | undefined;

    // Credential boundary
    hasCredentialBoundary(): boolean;
    getCredentialBoundary(): Scope | undefined;
    getCredentialAudience(): readonly string[];

    // Authorization shape
    loadV2EffectiveShape(): Promise<void>;
    loadAccessData(): Promise<void>;
    getEffectiveShape(): WireEffectiveShape | null;
    getEffectiveAccessProvenance(): AccessProvenance[];
    getShapeVersion(): number;
    clearAuthzDecisionCaches(): void;
    refreshShapeInBackground(): void;

    // Permission questions
    crossOrgAllows(request: ComponentPermissionRequest): boolean;
    deniesRequest(request: ComponentPermissionRequest): boolean;
    deniesAction(query: StatementGrantQuery, reach: DenyReach): boolean;
    hasFullTenantAuthority(): boolean;
    hasFullTenantAuthorityFor(
        component: ComponentName,
        operation: CrudOperation
    ): boolean;
    isPlatformAdmin(): boolean;
    canCrossOrganizations(): boolean;
    hasUnrestrictedDeviceRead(): boolean;
    grantsScopeAll(
        query: StatementGrantQuery,
        options: ScopeAllOptions
    ): boolean;
    grantsTenantWide(
        component: ComponentName,
        operation: CrudOperation
    ): boolean;
    hasOrgWideAllowAsync(
        component: ComponentName,
        operation: CrudOperation
    ): Promise<boolean>;
    isViewer(): boolean;
    hasNoPermissions(): boolean;
    canWrite(): boolean;
    allowsAction(action: AuthzAction, resourceType: string): boolean;
    hasCrudPermission(
        component: ComponentName,
        operation: CrudOperation
    ): boolean;
    canAccessItem(component: ComponentName, itemId: string | number): boolean;
    evaluateComponentPermission(request: ComponentPermissionRequest): boolean;
    evaluateComponentPermissionAsync(
        request: ComponentPermissionRequest
    ): Promise<boolean>;
    hasPermission(permission: string): boolean;
    hasExactPermission(permission: string): boolean;

    // Reach and device access
    accessibleReach(): Promise<AccessibleReach | null>;
    reachForOperation(
        component: ComponentName,
        operation: CrudOperation
    ): Promise<AccessibleReach | null>;
    accessibleLocationIds(): Promise<number[] | null>;
    getAllowedLocationIds(): Promise<number[] | null>;
    getAllowedDeviceIds(): Promise<string[] | null>;
    getAllowedIdsForResource<T extends number | string>(
        resourceType: string,
        scopeField: keyof Scope
    ): T[] | null;
    getAllowedIdsForComponent<T extends number | string>(
        component: ComponentName
    ): T[] | null;
    canAccessDevice(shellyId: string): Promise<boolean>;
    canAccessDeviceSync(shellyId: string): boolean | null;
    filterAccessibleDevices(shellyIDs: string[]): Promise<Set<string>>;
}
