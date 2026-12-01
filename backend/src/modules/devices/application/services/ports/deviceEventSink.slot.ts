// The slot behind the sink every device announces its changes through; ShellyEvents fills it when Nest builds the provider.
// The device it names is filled in by ../../types/devicesSlots.types.ts, so this file does not import the device class that reads it.
import type {entity_t, PathChange} from '../../../../../platform/rpc/types';

/** The device the sink is told about (AbstractDevice); ../../types/devicesSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/devicesSlots.types.ts
export interface DeviceEventSinkDevice {}

/** Where a device announces its changes. The events module connects itself when it loads, so a device never imports the module that reads devices. */
export interface DeviceEventSink {
    emitEntityAdded(entity: entity_t): unknown;
    emitEntityRemoved(entity: entity_t): unknown;
    emitEntityUpdated(entity: entity_t): unknown;
    emitShellySettings(device: DeviceEventSinkDevice): unknown;
    emitShellyStatus(
        device: DeviceEventSinkDevice,
        reason: string | string[],
        changes?: PathChange[],
        journal?: {tsEpochSec?: number}
    ): unknown;
    emitShellyDisconnected(device: DeviceEventSinkDevice): unknown;
    emitShellyConnected(device: DeviceEventSinkDevice): unknown;
    emitShellyDeviceInfo(device: DeviceEventSinkDevice): unknown;
    emitShellyPresence(device: DeviceEventSinkDevice): unknown;
}

const slot: {sink?: DeviceEventSink} = {};

export function setDeviceEventSink(sink: DeviceEventSink | undefined): void {
    slot.sink = sink;
}

/** The sink; undefined while unset, so a device built before Nest announces nothing. */
export function deviceEventSink(): DeviceEventSink | undefined {
    return slot.sink;
}
