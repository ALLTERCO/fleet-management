// Audit's types for other modules. Types only; no runtime code.
// A leaf module, so the row mapping, the writer and the builders share it
// without importing the audit logger.

export type AuditEventType =
    | 'login'
    | 'logout'
    | 'rpc'
    | 'device_online'
    | 'device_offline'
    | 'device_add'
    | 'device_delete'
    | 'device_reconnect_replace'
    | 'waiting_room_evict'
    | 'auto_admit_via_discovery'
    | 'device_identity_mismatch'
    | 'policy_default_change'
    | 'baseline_exclusion_change'
    | 'webhook_failure'
    | 'user_gdpr_erasure'
    | 'authz_grant_revoked'
    | 'notification_config_change'
    | 'notification_test_send'
    | 'notification_manual_retry'
    | 'notification_endpoint_reenable'
    | 'device_ingress'
    | 'rate_limit_exceeded'
    | 'mcp_tool_call';

/** One audit row as callers build it. */
export interface AuditLogEntry {
    eventType: AuditEventType;
    /** Optional caller-set event time. AuditLogger.log() stamps NOW() if unset.
     *  Preserves the original event time when entries spill through the DLQ
     *  and are drained later. */
    ts?: string;
    username?: string;
    /** Stable Zitadel subject. Username remains a display snapshot. */
    actorUserId?: string;
    /** A platform admin acted, recorded when it happened. */
    providerSupport?: boolean;
    /**
     * The scoped credential the call arrived on, when it was an agent rather
     * than a person. Answers "what did this key change?" after an incident.
     * Not named credentialId: the param redactor scrubs any key containing
     * "credential", so a field by that name would never survive to storage.
     */
    agentKeyId?: string;
    /** Shared by every row from one tool call, so they read as one action. */
    correlationId?: string;
    /** Primary device for single-device rows — kept for display/back-compat. */
    shellyId?: string;
    /** Every device touched by the row (1 for single, N for bulk). Used
     *  by the GIN-indexed audit_log.shelly_ids column for forensic queries. */
    shellyIds?: string[];
    /** Durable logical Fleet device references. External IDs remain snapshots. */
    deviceId?: number;
    deviceIds?: number[];
    method?: string;
    params?: unknown;
    success?: boolean;
    errorMessage?: string;
    ipAddress?: string;
    organizationId?: string;
}

/**
 * How a write was approved, as the audit trail records it.
 * - `prompt`: a person answered a prompt in their client for this call
 * - `standing`: a "stop asking" the person gave for this exact action
 * - `auto_routine`: the key's routine mode (tier B, reversible, time-limited)
 * - `token_human`: the confirm token was redeemed after a person said yes
 * - `token_agent`: the agent redeemed its own confirm token (tier B)
 * - `none`: the write needed no approval
 * The approval inbox adds `inbox_human` with its batch.
 */
export type McpApprovalRoute =
    | 'prompt'
    | 'standing'
    | 'auto_routine'
    | 'token_human'
    | 'token_agent'
    | 'none';

/** How long a remembered approval was granted for. */
export type McpGrantScope = 'ttl' | 'forever';

/** Which Node-RED flow and node made the call, as the audit row carries it. */
export interface AutomationSource {
    flowId?: string;
    nodeId?: string;
    flowName?: string;
}

export interface LoginAuditInput {
    username: string;
    actorUserId?: string;
    /** A platform admin acted, recorded when it happened. */
    providerSupport?: boolean;
    ipAddress?: string;
    success?: boolean;
    errorMessage?: string;
    organizationId?: string;
}

export interface RpcAuditInput {
    username?: string;
    actorUserId?: string;
    /** A platform admin acted, recorded when it happened. */
    providerSupport?: boolean;
    method: string;
    params?: unknown;
    success?: boolean;
    errorMessage?: string;
    organizationId?: string;
    ipAddress?: string;
    agentKeyId?: string;
    correlationId?: string;
    /** Node-RED flow/node that made the call; stored inside params. */
    automationSource?: AutomationSource;
}

// MCP doorway audit: which agent tool ran, on which method, and whether
// it was allowed. Complements the RPC-level 'rpc' event that Commander
// writes for the underlying call.
export interface McpAuditArgs {
    username?: string;
    tool: string;
    method?: string;
    success: boolean;
    errorMessage?: string;
    organizationId?: string | null;
    // Attribution: which agent credential + client, so an agent-token call is
    // distinguishable from the user's browser session. Not secrets.
    credentialId?: string;
    clientId?: string;
    /** Ties this row to the rpc rows the tool call caused. */
    correlationId?: string;
    /** W3C trace id the client sent, so an external trace can find this row. */
    traceId?: string;
    // 'prepare' = preview only (nothing ran); 'execute' = the write ran. Lets
    // the trail tell a planned fm_write apart from one that changed data.
    phase?: 'prepare' | 'execute';
    /** How the write was approved (fixed vocabulary, see McpApprovalRoute). */
    approval?: McpApprovalRoute;
    /** Set on the one row written when a "stop asking" is granted. */
    grant?: McpGrantScope;
}

/** One audit_log row as the query function returns it. */
export interface AuditLogRow {
    id: number;
    ts: Date;
    event_type: string;
    username: string | null;
    shelly_id: string | null;
    shelly_ids: string[] | null;
    device_id: number | null;
    device_ids: number[] | null;
    method: string | null;
    params: Record<string, unknown>;
    success: boolean;
    error_message: string | null;
    ip_address: string | null;
    organization_id: string | null;
    agent_key_id: string | null;
    correlation_id: string | null;
    actor_user_id: string | null;
    provider_support: boolean;
}

// params stays an object so SQL e->'params' is queryable JSONB, not a string.
export interface AuditBatchRow {
    ts: string | null;
    event_type: string;
    username: string | null;
    actor_user_id: string | null;
    provider_support: boolean;
    shelly_id: string | null;
    shelly_ids: string[] | null;
    device_id: number | null;
    device_ids: number[] | null;
    method: string | null;
    params: unknown;
    success: boolean;
    error_message: string | null;
    ip_address: string | null;
    organization_id: string | null;
    agent_key_id: string | null;
    correlation_id: string | null;
}
