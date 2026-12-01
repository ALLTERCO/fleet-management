// Runs the audit module's boot and shutdown steps for the app boot.

import {
    AUDIT_RPC,
    AUTHZ_AUDIT_RPC,
    scrubHistoricalAuditSecrets
} from '../../modules/audit/audit.module';
import * as AuditLogger from '../../modules/audit/public/audit.bridge';

import type {Audit} from '../../modules/audit/audit.module';

export {Audit} from '../../modules/audit/audit.module';

/** The RPC namespaces audit registers at their own place in the boot order. */
export const AUDIT_RPC_NAMESPACES = {
    audit: AUDIT_RPC.namespace,
    authzAudit: AUTHZ_AUDIT_RPC.namespace
} as const;

/** Removes secrets that older versions stored in audit rows. */
export function scrubAuditSecrets(): Promise<void> {
    return scrubHistoricalAuditSecrets();
}

/** Starts the periodic batch-flush of the audit queue. */
export function startAuditFlushTimer(): void {
    AuditLogger.startAuditFlushTimer();
}

/** Stops the periodic batch-flush of the audit queue. */
export function stopAuditFlushTimer(): void {
    AuditLogger.stopAuditFlushTimer();
}

/** Writes the pending audit queue. */
export function flushAuditLog(): Promise<void> {
    return AuditLogger.flush();
}

/** Spills rows that do not fit the queue to Redis and starts the drainer. */
export function startAuditOverflow(audit: Audit): void {
    // The logger needs the outcome to count a row that could not be kept.
    AuditLogger.setAuditSpillHook((entry) => audit.spillAuditEntry(entry));
    audit.startAuditDrainer();
}
