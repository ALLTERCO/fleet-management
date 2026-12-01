// The slot behind the BluAssistConnectionTracker for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The BluAssistConnectionTracker as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface BluAssistConnectionTrackerSlot {}

const slot: {instance?: BluAssistConnectionTrackerSlot} = {};

export function setBluAssistConnectionTracker(
    instance: BluAssistConnectionTrackerSlot | undefined
): void {
    slot.instance = instance;
}

/** The BluAssistConnectionTracker; throws while unset (before Nest built it). */
export function readyBluAssistConnectionTracker(): BluAssistConnectionTrackerSlot {
    if (!slot.instance) {
        throw new Error('bluassistconnectiontracker_not_ready');
    }
    return slot.instance;
}
