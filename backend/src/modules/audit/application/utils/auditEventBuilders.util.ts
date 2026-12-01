// Pure audit event builders, split from enqueueing so each shape is unit-testable.

import {normalizeActor} from '@contracts/auditActors';
import {redactSensitiveParams} from '@platform/shared/utils/paramRedaction';

import {AUTOMATION_SOURCE_PARAM} from './auditBatchRow.util';

import type {
    AuditLogEntry,
    AutomationSource,
    LoginAuditInput,
    McpAuditArgs,
    RpcAuditInput
} from '../../public/types/audit.types';
import type {AuditDeviceLookup} from '../types/audit.interfaces';

export {redactSensitiveParams} from '@platform/shared/utils/paramRedaction';

export function attachLogicalDeviceRefs(
    entry: AuditLogEntry,
    deviceLookup: AuditDeviceLookup | undefined
): AuditLogEntry {
    if (entry.deviceId !== undefined || entry.deviceIds !== undefined) {
        return entry;
    }
    const externalIds =
        entry.shellyIds && entry.shellyIds.length > 0
            ? entry.shellyIds
            : entry.shellyId
              ? [entry.shellyId]
              : [];
    if (externalIds.length === 0) return entry;
    const logicalIds = externalIds.map(
        (externalId) => deviceLookup?.(externalId)?.id
    );
    if (logicalIds.some((id) => id === undefined)) return entry;
    const deviceIds = logicalIds as number[];
    return {
        ...entry,
        deviceId: deviceIds.length === 1 ? deviceIds[0] : undefined,
        deviceIds
    };
}

export function buildLoginAuditEvent(input: LoginAuditInput): AuditLogEntry {
    return {
        eventType: 'login',
        username: normalizeActor(input.username),
        actorUserId: input.actorUserId,
        providerSupport: input.providerSupport,
        ipAddress: input.ipAddress,
        success: input.success ?? true,
        errorMessage: input.errorMessage,
        organizationId: input.organizationId
    };
}

/** Every shellyID referenced by RPC params (single or bulk). */
function extractShellyIds(params: unknown): string[] {
    if (!params || typeof params !== 'object') return [];
    const out: string[] = [];
    if ('shellyID' in params && typeof params.shellyID === 'string')
        out.push(params.shellyID);
    if ('shellyIDs' in params && Array.isArray(params.shellyIDs)) {
        for (const id of params.shellyIDs) {
            if (typeof id === 'string') out.push(id);
        }
    }
    return out;
}

// No column for it, so it rides in params under a key no RPC param uses.
function withAutomationSource(
    params: unknown,
    source: AutomationSource | undefined
): unknown {
    if (!source) return params;
    return {...(params ?? {}), [AUTOMATION_SOURCE_PARAM]: source};
}

export function buildRpcAuditEvent(input: RpcAuditInput): AuditLogEntry {
    const safeParams = withAutomationSource(
        redactSensitiveParams(input.method, input.params),
        input.automationSource
    );
    const ids = extractShellyIds(input.params);

    return {
        eventType: 'rpc',
        username: normalizeActor(input.username),
        actorUserId: input.actorUserId,
        providerSupport: input.providerSupport,
        method: input.method,
        params: safeParams,
        shellyId: ids.length === 1 ? ids[0] : undefined,
        shellyIds: ids,
        success: input.success ?? true,
        errorMessage: input.errorMessage,
        organizationId: input.organizationId,
        ipAddress: input.ipAddress,
        agentKeyId: input.agentKeyId,
        correlationId: input.correlationId
    };
}

// Pure builder, split from enqueueing so the event shape is unit-testable.
export function buildMcpAuditEvent(args: McpAuditArgs): AuditLogEntry {
    const params: Record<string, unknown> = {};
    // The key id goes on its own column, never into params: the param redactor
    // scrubs anything whose name contains "credential", so storing it here
    // wrote '[REDACTED]' and the trail lost the one field it existed for.
    if (args.clientId) params.clientId = args.clientId;
    if (args.phase) params.phase = args.phase;
    if (args.approval) params.approval = args.approval;
    if (args.grant) params.grant = args.grant;
    if (args.traceId) params.traceId = args.traceId;
    return {
        eventType: 'mcp_tool_call',
        username: normalizeActor(args.username),
        method: args.method ? `${args.tool}:${args.method}` : args.tool,
        params: Object.keys(params).length > 0 ? params : undefined,
        success: args.success,
        errorMessage: args.errorMessage,
        agentKeyId: args.credentialId,
        correlationId: args.correlationId,
        organizationId: args.organizationId ?? undefined
    };
}
