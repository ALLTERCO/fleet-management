// Plain types other modules hand to ai-assistant's facade (TARGET 6.4).
import type {DeviceFence} from '@modules/device-connection/public/types/deviceConnection.types';
import type {
    DeviceObservation,
    ResourceObservation
} from '@modules/devices/public/types/devices.journalObservation.types';

/** One device event to write to the event journal. */
export interface DeviceJournalObservation extends DeviceObservation {
    // The connection that saw it; taken when the row is queued.
    fence?: DeviceFence;
}

/** One inventory or group lifecycle event to write to the event journal. */
export type ResourceJournalObservation = ResourceObservation;

/** Turns on routine-event journaling for one device for some minutes. */
export interface DeviceJournalDebugInput {
    organizationId: string;
    deviceId: string;
    minutes: number;
    userId?: string;
}

/** When the device's debug journaling ends; null when it is off. */
export interface DeviceJournalDebugResult {
    until: string | null;
}
