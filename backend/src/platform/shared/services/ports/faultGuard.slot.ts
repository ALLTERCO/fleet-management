// The slot behind the fault guard for plain function files that cannot take it by constructor yet; the shared module fills it when Nest builds it.

/** The FaultGuard as the slot holds it; ../../types/sharedSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/sharedSlots.types.ts
export interface FaultGuardSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: FaultGuardSlot} = {};

export function setFaultGuard(instance: FaultGuardSlot | undefined): void {
    slot.instance = instance;
}

/** The fault guard; throws while unset (before Nest built it). */
export function readyFaultGuard(): FaultGuardSlot {
    if (!slot.instance) {
        throw new Error('fault_guard_not_ready');
    }
    return slot.instance;
}
