import {normalizeActor, SYSTEM_ACTOR} from '@contracts/auditActors';
import {tuning} from '@platform/config';
import {
    incrementCounter,
    isDbWritesDisabled,
    registerModule
} from '@platform/observability/Observability';

import {entryToBatchRow} from '../utils/auditBatchRow.util';
import {
    buildLoginAuditEvent,
    buildMcpAuditEvent,
    buildRpcAuditEvent
} from '../utils/auditEventBuilders.util';
import {buildDeviceAuditEvent} from './auditDeviceEvents.service';
import {writeAuditRow} from './auditRowWriter.service';
import {readyAuditLog} from './ports/auditLog.slot';

import type {
    AuditLogEntry,
    McpAuditArgs,
    RpcAuditInput
} from '../../public/types/audit.types';
import type {AuditDeviceLookup} from '../types/audit.interfaces';
import type {AuditSpillHook} from '../types/auditSpill.types';

export {
    buildLoginAuditEvent,
    buildMcpAuditEvent,
    buildRpcAuditEvent,
    redactSensitiveParams
} from '../utils/auditEventBuilders.util';
export {buildDeviceAuditEvent} from './auditDeviceEvents.service';
export {query} from './auditQuery.service';

export type {
    AuditEventType,
    AuditLogEntry,
    AuditLogRow,
    LoginAuditInput,
    McpAuditArgs,
    RpcAuditInput
} from '../../public/types/audit.types';

import {AUDIT_METRIC} from '../types/auditMetrics.types';

export type {AuditSpillHook} from '../types/auditSpill.types';

export function setAuditSpillHook(hook: AuditSpillHook | undefined): void {
    readyAuditLog().setSpillHook(hook);
}

export function startAuditFlushTimer(): void {
    readyAuditLog().startFlushTimer();
}

export function stopAuditFlushTimer(): void {
    readyAuditLog().stopFlushTimer();
}

export function log(entry: AuditLogEntry): Promise<number | null> {
    return readyAuditLog().log(entry);
}

export async function logDurable(entry: AuditLogEntry): Promise<void> {
    if (isDbWritesDisabled()) {
        throw new Error('Audit persistence is disabled');
    }
    incrementCounter(AUDIT_METRIC.entries);
    const owned = readyAuditLog().withDeviceRefs(entry);
    const stamped: AuditLogEntry = owned.ts
        ? owned
        : {...owned, ts: new Date().toISOString()};
    try {
        await writeAuditRow(
            entryToBatchRow(
                stamped,
                tuning.audit.maxParamsChars,
                tuning.audit.persistedErrorMessageMaxChars
            )
        );
    } catch (error) {
        incrementCounter(AUDIT_METRIC.writeErrors);
        throw error;
    }
}

export function connectAuditDeviceLookup(
    lookup: AuditDeviceLookup | undefined
): void {
    readyAuditLog().connectDeviceLookup(lookup);
}

/** OWASP API4:2023 — record rate-limit rejections for forensic detection of
 *  brute-force / scraping patterns. Bounded by the audit queue (drop-oldest
 *  spills to DLQ), so a flood attacker can't blow the log. */
export function logRateLimitExceeded(args: {
    username?: string;
    method: string;
    scope: 'user' | 'organization' | 'http_route';
    ipAddress?: string;
    organizationId?: string | null;
}): Promise<number | null> {
    return log({
        eventType: 'rate_limit_exceeded',
        username: args.username ? normalizeActor(args.username) : undefined,
        method: args.method,
        params: {scope: args.scope},
        success: false,
        ipAddress: args.ipAddress,
        organizationId: args.organizationId ?? undefined
    });
}

// Positional wrapper retained for existing authentication call sites.
export function logLogin(
    username: string,
    ipAddress?: string,
    success = true,
    errorMessage?: string,
    organizationId?: string,
    actorUserId?: string
): Promise<number | null> {
    return log(
        buildLoginAuditEvent({
            username,
            ipAddress,
            success,
            errorMessage,
            organizationId,
            actorUserId
        })
    );
}

export function logRpc(input: RpcAuditInput): Promise<number | null> {
    return log(buildRpcAuditEvent(input));
}

export function logMcpTool(args: McpAuditArgs): Promise<number | null> {
    return log(buildMcpAuditEvent(args));
}

export function logDeviceOnline(shellyId: string): Promise<number | null> {
    return log(buildDeviceAuditEvent({eventType: 'device_online', shellyId}));
}

interface DeviceStatusShape {
    devicepower?: unknown;
    sys?: {wakeup_period?: number};
}

/** Battery/sleep-mode devices go offline between reports by design. */
function isBatteryPoweredDevice(shellyId: string): boolean {
    const device = readyAuditLog().findDevice(shellyId);
    if (!device) return false;
    const status = device.status as DeviceStatusShape | undefined;
    if (!status) return false;
    if (status.devicepower) return true;
    if ((status.sys?.wakeup_period ?? 0) > 0) return true;
    return false;
}

export function logDeviceOffline(
    shellyId: string
): Promise<number | null> | undefined {
    if (isBatteryPoweredDevice(shellyId)) return;
    return log(buildDeviceAuditEvent({eventType: 'device_offline', shellyId}));
}

export function logDeviceAdd(
    shellyId: string,
    username?: string
): Promise<number | null> {
    return log(
        buildDeviceAuditEvent({eventType: 'device_add', shellyId, username})
    );
}

export function logDeviceDelete(
    shellyId: string,
    username?: string
): Promise<number | null> {
    return log(
        buildDeviceAuditEvent({eventType: 'device_delete', shellyId, username})
    );
}

export function logWaitingRoomEvict(
    shellyId: string,
    reason: 'lru' | 'ttl' | 'duplicate'
): Promise<number | null> {
    return log({
        eventType: 'waiting_room_evict',
        username: SYSTEM_ACTOR,
        shellyId,
        shellyIds: [shellyId],
        params: {reason}
    });
}

// Discovery.AdmitDevice intent matched on reconnect → device auto-admitted
// into the requesting org without operator interaction. Forensic record.
export function logAutoAdmitViaDiscovery(input: {
    shellyId: string;
    organizationId: string;
    groupId: number | null;
    createdBy: string | null;
}): Promise<number | null> {
    return log({
        eventType: 'auto_admit_via_discovery',
        username: SYSTEM_ACTOR,
        shellyId: input.shellyId,
        shellyIds: [input.shellyId],
        organizationId: input.organizationId,
        params: {
            intent_org: input.organizationId,
            intent_group: input.groupId,
            intent_created_by: input.createdBy
        }
    });
}

// Old in-memory device displaced by a new connection with the same shellyID.
export function logDeviceReconnectReplace(
    shellyId: string,
    params: Record<string, unknown>
): Promise<number | null> {
    return log({
        eventType: 'device_reconnect_replace',
        username: SYSTEM_ACTOR,
        shellyId,
        shellyIds: [shellyId],
        params
    });
}

// Audit-log opt-out is now per-method, declared at the component level
// via `@Component.NoAudit`. Commander reads `component.shouldAuditMethod`
// before emitting a log entry — no central skip-list. See
// `backend/src/model/component/Component.ts` for the decorator and
// per-component overrides (e.g. DeviceComponent.list, EntityComponent.list,
// FleetComponent.getMetrics). Energy.Query / Energy.Current are
// deliberately NOT decorated — they are the forensic trail for
// "who queried which device's energy data" and must be retained for
// GDPR / customer-audit queries.

// Export flush function for shutdown cleanup
export function flush(): Promise<void> {
    return readyAuditLog().flush();
}

// Get queue length for monitoring
export function getQueueLength(): number {
    return readyAuditLog().queueLength();
}

registerModule('audit', {
    stats: () => ({
        queueLength: readyAuditLog().queueLength()
    }),
    topology: {
        role: 'transform',
        cluster: 'storage',
        upstreams: ['wsCommands'],
        downstreams: ['dbPool'],
        label: 'Audit Log',
        description: 'Audit trail writer',
        route: '/monitoring/audit-log'
    }
});
