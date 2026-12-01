// The slot behind Commander for plain function files that cannot take it by constructor yet; rpc-core's module fills it when Nest builds it.

/** The Commander as the slot holds it; ../../types/rpcCoreSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/rpcCoreSlots.types.ts
export interface CommanderSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: CommanderSlot} = {};

export function setCommander(instance: CommanderSlot | undefined): void {
    slot.instance = instance;
}

/** Commander; throws while unset (before Nest built it). */
export function readyCommander(): CommanderSlot {
    if (!slot.instance) {
        throw new Error('commander_not_ready');
    }
    return slot.instance;
}
