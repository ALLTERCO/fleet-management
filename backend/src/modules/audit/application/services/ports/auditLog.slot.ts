// The slot behind the AuditLog for the plain exported functions that call it; the audit facade module fills it when Nest builds the provider.
import type {AuditLog} from '../auditLog.service';

const slot: {instance?: AuditLog} = {};

export function setAuditLog(instance: AuditLog | undefined): void {
    slot.instance = instance;
}

/** The AuditLog; throws while unset (before Nest built it). */
export function readyAuditLog(): AuditLog {
    if (!slot.instance) {
        throw new Error('auditlog_not_ready');
    }
    return slot.instance;
}
