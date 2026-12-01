// The slot behind the authz audit writer for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds the writer.

/** The AuthzAuditWriter as the slot holds it; ../../types/identityAccessSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/identityAccessSlots.types.ts
export interface AuthzAuditWriterSlot {}

// One slot, filled as the writer is built.
const slot: {writer?: AuthzAuditWriterSlot} = {};

export function setAuthzAuditWriter(
    writer: AuthzAuditWriterSlot | undefined
): void {
    slot.writer = writer;
}

/** The authz audit writer; throws while unset (before Nest built it). */
export function readyAuthzAuditWriter(): AuthzAuditWriterSlot {
    if (!slot.writer) {
        throw new Error('authz_audit_writer_not_ready');
    }
    return slot.writer;
}
