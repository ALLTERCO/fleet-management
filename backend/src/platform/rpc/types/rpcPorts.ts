// What a call asks outside rpc-core. Abstract classes, so each is also its
// Nest token; app's ports module fills each with an adapter.

import type {
    ComponentName,
    CrudOperation
} from '../../../types/api/permissions';
import type {LogScope} from '../../shared/services/logScope';
import type {Caller} from '../Caller';

export interface CrudPermissionRequest {
    sender: Caller;
    component: ComponentName;
    operation: CrudOperation;
    itemId: string | number | undefined;
}

export interface TenantAdminRequest {
    component: ComponentName | null;
    operation: CrudOperation;
}

/** The permission questions a call asks; identity-access answers them. */
export abstract class PermissionPolicy {
    /** The one place a CRUD decision is made. */
    public abstract canPerformCrudOperation(
        request: CrudPermissionRequest
    ): Promise<boolean>;

    public abstract canUsePlatformAdmin(sender: Caller): boolean;

    /** Whether the sender may act in an organization other than its own (super admins only). */
    public abstract canCrossOrganizations(sender: Caller): boolean;

    public abstract hasTenantAdminAuthorityFor(
        sender: Caller,
        request: TenantAdminRequest
    ): boolean;

    /** The organization a scope-aware call runs in; throws when the sender may not use it. */
    public abstract requireOrganizationId(
        sender: Caller,
        params?: {organizationId?: string}
    ): string;
}

/** Which Node-RED flow and node made a call. */
export interface RpcAutomationSource {
    flowId?: string;
    nodeId?: string;
    flowName?: string;
}

/** One audit row for one call, as Commander saw it. */
export interface RpcAuditCall {
    username: string | undefined;
    actorUserId: string | undefined;
    providerSupport: boolean;
    method: string;
    params: unknown;
    success?: boolean;
    errorMessage?: string;
    organizationId: string | undefined;
    ipAddress: string | undefined;
    agentKeyId: string | undefined;
    correlationId: string | undefined;
    automationSource: RpcAutomationSource | undefined;
}

/** Where Commander writes a call's audit row; the audit module owns it. */
export abstract class RpcAuditSink {
    /** The MCP tool call running now, which this call's row is tied to. */
    public abstract currentCorrelationId(): string | undefined;

    public abstract recordCall(call: RpcAuditCall): void;
}

export interface RpcCallRequest {
    method: string;
    params: unknown;
}

/** Caller rules Commander applies before lookup; identity-access and Node-RED own them. */
export abstract class RpcCallPolicy {
    /** Throws when the caller may never run this method, whatever its rights. */
    public abstract assertMayCall(sender: Caller, call: RpcCallRequest): void;

    public abstract isProviderSupport(sender: Caller): boolean;

    public abstract logScopeFor(sender: Caller): LogScope | null | undefined;

    public abstract currentAutomationSource(): RpcAutomationSource | undefined;
}

export type RateLimitPool = 'general' | 'expensive' | 'billing';

/** Per-method limits the transports enforce before a call reaches Commander. */
export abstract class RpcTransportLimits {
    public abstract declareRateLimitPool(
        method: string,
        pool: RateLimitPool
    ): void;

    public abstract declareScopedTokenPurpose(
        method: string,
        purpose: string
    ): void;
}

export interface RpcPorts {
    permissionPolicy: PermissionPolicy;
    auditSink: RpcAuditSink;
    callPolicy: RpcCallPolicy;
    transportLimits: RpcTransportLimits;
}
