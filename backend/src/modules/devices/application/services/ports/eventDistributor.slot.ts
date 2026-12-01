// The slot behind the event distributor for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The EventDistributor as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface EventDistributorSlot {}

const slot: {distributor?: EventDistributorSlot} = {};

export function setEventDistributor(
    distributor: EventDistributorSlot | undefined
): void {
    slot.distributor = distributor;
}

/** The event distributor; throws while unset (before Nest built it). */
export function readyEventDistributor(): EventDistributorSlot {
    if (!slot.distributor) {
        throw new Error('event_distributor_not_ready');
    }
    return slot.distributor;
}
