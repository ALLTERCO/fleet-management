// What devices' runtime hands device-connection's message handler and snapshot
// store: the device a frame belongs to and the plain rows it queues. Devices
// declares them; device-connection's handler fits them as they are.
import type AbstractDevice from '../../application/services/AbstractDevice';
import type {DeviceFence} from './devices.fence.types';
import type {BTHomeActionEvent} from './devices.types';

/** The device a frame belongs to: the base device plus the features the handler calls. */
export type RuntimeMessageDevice = AbstractDevice & {
    fetchComponent(key: string): Promise<unknown>;
    forwardComponentEvent(key: string, event: BTHomeActionEvent): void;
    rememberBTHomeRuntimeEvent(
        key: string,
        event: BTHomeActionEvent,
        idx?: number | null,
        channel?: number | null,
        ts?: number | null
    ): void;
    rememberBTHomeDiscovery(record: {
        addr: string;
        localName?: string;
        modelNumericId?: number;
        rssi?: number;
        ts?: number;
        heardAtMs?: number;
    }): void;
};

/** One numeric status value queued for the status timeline. */
export interface StatusValueInput {
    ts: number;
    deviceId: number;
    shellyId: string;
    organizationId?: string;
    field: string;
    value: number;
    previousValue?: unknown;
}

/** One (component, field, value) reading routed into the energy pipeline. */
export interface RuntimeEnergyRowInput {
    componentKey: string;
    fieldName: string;
    deviceId: number;
    organizationId?: string;
    // Cache key + handle for the parent device's component config.
    shellyId: string;
    value: number;
    lastValue: unknown;
    ts: number;
}

/** One device snapshot row handed to the snapshot store. */
export interface RuntimeSnapshotEntry {
    externalId: string;
    jdoc: unknown;
    fence?: DeviceFence;
    organizationId?: string;
}
