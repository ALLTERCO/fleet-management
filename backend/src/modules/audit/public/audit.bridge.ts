// Temporary bridge: audit's functions for callers that are not Nest providers yet.
import {
    buildLoginAuditEvent as auditLoggerBuildLoginAuditEvent,
    connectAuditDeviceLookup as auditLoggerConnectAuditDeviceLookup,
    flush as auditLoggerFlush,
    log as auditLoggerLog,
    logAutoAdmitViaDiscovery as auditLoggerLogAutoAdmitViaDiscovery,
    logDeviceAdd as auditLoggerLogDeviceAdd,
    logDeviceDelete as auditLoggerLogDeviceDelete,
    logDeviceOffline as auditLoggerLogDeviceOffline,
    logDeviceOnline as auditLoggerLogDeviceOnline,
    logDeviceReconnectReplace as auditLoggerLogDeviceReconnectReplace,
    logDurable as auditLoggerLogDurable,
    logLogin as auditLoggerLogLogin,
    logMcpTool as auditLoggerLogMcpTool,
    logRateLimitExceeded as auditLoggerLogRateLimitExceeded,
    logRpc as auditLoggerLogRpc,
    logWaitingRoomEvict as auditLoggerLogWaitingRoomEvict,
    query as auditLoggerQuery,
    redactSensitiveParams as auditLoggerRedactSensitiveParams,
    setAuditSpillHook as auditLoggerSetAuditSpillHook,
    startAuditFlushTimer as auditLoggerStartAuditFlushTimer,
    stopAuditFlushTimer as auditLoggerStopAuditFlushTimer
} from '../application/services/AuditLogger';

import type {
    AuditEventType,
    AuditLogEntry,
    AuditLogRow,
    AuditSpillHook,
    LoginAuditInput,
    McpAuditArgs,
    RpcAuditInput
} from '../application/services/AuditLogger';
import type {AuditDeviceLookup} from '../application/types/audit.interfaces';

/** Queues one audit row. */
export function log(entry: AuditLogEntry): Promise<number | null> {
    return auditLoggerLog(entry);
}

/** Writes one audit row now; throws when the write fails. */
export function logDurable(entry: AuditLogEntry): Promise<void> {
    return auditLoggerLogDurable(entry);
}

/** Writes one login audit row. */
export function logLogin(
    username: string,
    ipAddress?: string,
    success = true,
    errorMessage?: string,
    organizationId?: string,
    actorUserId?: string
): Promise<number | null> {
    return auditLoggerLogLogin(
        username,
        ipAddress,
        success,
        errorMessage,
        organizationId,
        actorUserId
    );
}

/** Builds the audit entry of one login. */
export function buildLoginAuditEvent(input: LoginAuditInput): AuditLogEntry {
    return auditLoggerBuildLoginAuditEvent(input);
}

/** Writes one RPC audit row. */
export function logRpc(input: RpcAuditInput): Promise<number | null> {
    return auditLoggerLogRpc(input);
}

/** Writes one MCP tool audit row. */
export function logMcpTool(args: McpAuditArgs): Promise<number | null> {
    return auditLoggerLogMcpTool(args);
}

/** Writes one rate-limit rejection row. */
export function logRateLimitExceeded(args: {
    username?: string;
    method: string;
    scope: 'user' | 'organization' | 'http_route';
    ipAddress?: string;
    organizationId?: string | null;
}): Promise<number | null> {
    return auditLoggerLogRateLimitExceeded(args);
}

/** Writes one auto-admit-via-discovery row. */
export function logAutoAdmitViaDiscovery(input: {
    shellyId: string;
    organizationId: string;
    groupId: number | null;
    createdBy: string | null;
}): Promise<number | null> {
    return auditLoggerLogAutoAdmitViaDiscovery(input);
}

/** Writes one device-online row. */
export function logDeviceOnline(shellyId: string): Promise<number | null> {
    return auditLoggerLogDeviceOnline(shellyId);
}

/** Writes one device-offline row (skipped for battery devices). */
export function logDeviceOffline(
    shellyId: string
): Promise<number | null> | undefined {
    return auditLoggerLogDeviceOffline(shellyId);
}

/** Writes one device-add row. */
export function logDeviceAdd(
    shellyId: string,
    username?: string
): Promise<number | null> {
    return auditLoggerLogDeviceAdd(shellyId, username);
}

/** Writes one device-delete row. */
export function logDeviceDelete(
    shellyId: string,
    username?: string
): Promise<number | null> {
    return auditLoggerLogDeviceDelete(shellyId, username);
}

/** Writes one waiting-room eviction row. */
export function logWaitingRoomEvict(
    shellyId: string,
    reason: 'lru' | 'ttl' | 'duplicate'
): Promise<number | null> {
    return auditLoggerLogWaitingRoomEvict(shellyId, reason);
}

/** Writes one device-reconnect-replace row. */
export function logDeviceReconnectReplace(
    shellyId: string,
    params: Record<string, unknown>
): Promise<number | null> {
    return auditLoggerLogDeviceReconnectReplace(shellyId, params);
}

/** Connects the device lookup the queue uses for device refs. */
export function connectAuditDeviceLookup(
    lookup: AuditDeviceLookup | undefined
): void {
    return void auditLoggerConnectAuditDeviceLookup(lookup);
}

/** Replaces secrets in RPC params before logging. */
export function redactSensitiveParams(
    method: string,
    params: unknown
): unknown {
    return auditLoggerRedactSensitiveParams(method, params);
}

/** Reads audit rows. */
export function query(params: {
    organizationId: string | null;
    from?: Date;
    to?: Date;
    eventTypes?: AuditEventType[];
    username?: string;
    shellyId?: string;
    agentKeyId?: string;
    correlationId?: string;
    limit?: number;
    offset?: number;
}): Promise<AuditLogRow[]> {
    return auditLoggerQuery(params);
}

/** Writes every queued row now. */
export function flush(): Promise<void> {
    return auditLoggerFlush();
}

/** Sets where rows go when the queue overflows. */
export function setAuditSpillHook(hook: AuditSpillHook | undefined): void {
    return void auditLoggerSetAuditSpillHook(hook);
}

/** Starts the queue's flush timer. */
export function startAuditFlushTimer(): void {
    return void auditLoggerStartAuditFlushTimer();
}

/** Stops the queue's flush timer. */
export function stopAuditFlushTimer(): void {
    return void auditLoggerStopAuditFlushTimer();
}
