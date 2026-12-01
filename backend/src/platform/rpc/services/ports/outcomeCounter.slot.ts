// The slot behind the RPC outcome counter for plain function files that cannot take it by constructor yet; rpc-core's module fills it when Nest builds it.

/** The OutcomeCounter as the slot holds it; ../../types/rpcCoreSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/rpcCoreSlots.types.ts
export interface OutcomeCounterSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: OutcomeCounterSlot} = {};

export function setOutcomeCounter(
    instance: OutcomeCounterSlot | undefined
): void {
    slot.instance = instance;
}

/** The outcome counter; throws while unset (before Nest built it). */
export function readyOutcomeCounter(): OutcomeCounterSlot {
    if (!slot.instance) {
        throw new Error('outcome_counter_not_ready');
    }
    return slot.instance;
}
