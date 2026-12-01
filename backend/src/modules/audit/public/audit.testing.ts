// Tests-only door: audit's queue length, event builders and batch-row helpers
// for specs. Production code never imports this file.

import {
    buildDeviceAuditEvent as auditLoggerBuildDeviceAuditEvent,
    buildMcpAuditEvent as auditLoggerBuildMcpAuditEvent,
    buildRpcAuditEvent as auditLoggerBuildRpcAuditEvent,
    getQueueLength as auditLoggerGetQueueLength
} from '../application/services/AuditLogger';
import {connectPlatformAudit} from '../application/services/auditPlatformPort.service';
import {
    entryToBatchRow as auditBatchRowEntryToBatchRow,
    scrubSensitiveValues as auditBatchRowScrubSensitiveValues
} from '../application/utils/auditBatchRow.util';

import type {
    AuditBatchRow as AuditBatchRowShape,
    AuditEventType,
    AuditLogEntry,
    McpAuditArgs,
    RpcAuditInput
} from './types/audit.types';

// Specs that read the audit queue run without app start, so the door connects
// platform's port as app start does.
connectPlatformAudit();

/** Number of audit entries waiting in the in-memory queue. */
export function getQueueLength(): number {
    return auditLoggerGetQueueLength();
}

/** Builds the audit entry for one RPC call. */
export function buildRpcAuditEvent(input: RpcAuditInput): AuditLogEntry {
    return auditLoggerBuildRpcAuditEvent(input);
}

/** Builds the audit entry for one MCP tool call. */
export function buildMcpAuditEvent(args: McpAuditArgs): AuditLogEntry {
    return auditLoggerBuildMcpAuditEvent(args);
}

/** Builds the audit entry for one device event. */
export function buildDeviceAuditEvent(args: {
    eventType: AuditEventType;
    shellyId: string;
    username?: string;
}): AuditLogEntry {
    return auditLoggerBuildDeviceAuditEvent(args);
}

/** Turns one audit entry into the row the batch writer inserts. */
export function entryToBatchRow(
    entry: AuditLogEntry,
    paramsMaxChars = 10_000,
    errorMessageMaxChars = 2048
): AuditBatchRowShape {
    return auditBatchRowEntryToBatchRow(
        entry,
        paramsMaxChars,
        errorMessageMaxChars
    );
}

/** Hides sensitive values inside a parameter value. */
export function scrubSensitiveValues(value: unknown, method?: string): unknown {
    return auditBatchRowScrubSensitiveValues(value, method);
}
