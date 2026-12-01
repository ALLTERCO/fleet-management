// The slot behind the DeviceLoadLedger for the plain exported functions that call it; the devices module fills it when Nest builds the provider.

/** The DeviceLoadLedger as the slot holds it; ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface DeviceLoadLedgerSlot {}

const slot: {instance?: DeviceLoadLedgerSlot} = {};

export function setDeviceLoadLedger(
    instance: DeviceLoadLedgerSlot | undefined
): void {
    slot.instance = instance;
}

/** The DeviceLoadLedger; throws while unset (before Nest built it). */
export function readyDeviceLoadLedger(): DeviceLoadLedgerSlot {
    if (!slot.instance) {
        throw new Error('deviceloadledger_not_ready');
    }
    return slot.instance;
}
