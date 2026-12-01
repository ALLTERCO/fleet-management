// The slot behind the component event lookup for plain function files that cannot take it by constructor yet; rpc-core's module fills it when Nest builds it.

/** The ComponentEvents as the slot holds it; ../../types/rpcCoreSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/rpcCoreSlots.types.ts
export interface ComponentEventsSlot {}

// One slot, filled as the provider is built.
const slot: {instance?: ComponentEventsSlot} = {};

export function setComponentEvents(
    instance: ComponentEventsSlot | undefined
): void {
    slot.instance = instance;
}

/** The component event lookup; throws while unset (before Nest built it). */
export function readyComponentEvents(): ComponentEventsSlot {
    if (!slot.instance) {
        throw new Error('component_events_not_ready');
    }
    return slot.instance;
}
