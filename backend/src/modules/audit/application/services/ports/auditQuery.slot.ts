// The slot behind the AuditQuery for the plain exported functions that call it; the audit module fills it when Nest builds the provider.

/** The AuditQuery as the slot holds it; ../../types/auditSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/auditSlots.types.ts
export interface AuditQuerySlot {}

const slot: {instance?: AuditQuerySlot} = {};

export function setAuditQuery(instance: AuditQuerySlot | undefined): void {
    slot.instance = instance;
}

/** The AuditQuery; throws while unset (before Nest built it). */
export function readyAuditQuery(): AuditQuerySlot {
    if (!slot.instance) {
        throw new Error('auditquery_not_ready');
    }
    return slot.instance;
}
