// Shapes devices' status virtual projection port speaks, restated structurally
// from virtual-devices so devices never imports that module.
import type {DeviceFence} from './devices.fence.types';

/** Parallel arrays of status rows, as the status pipeline persists them. */
export interface DevicesStatusBatch {
    p_ts: number[];
    p_id: number[];
    p_field: string[];
    p_field_group: string[];
    p_value: number[];
    p_prev_value: number[];
}

/** A device whose rows are in a batch, with the connection that observed them. */
export interface DevicesStatusSourceDevice {
    deviceListId: number;
    externalId: string;
    organizationId: string;
    fence?: DeviceFence;
}

/** One persisted status reading the drainer hands to virtual projection. */
export interface DevicesStatusProjectionEntry {
    sourceDeviceListId: number;
    /** Source tenant when known; unknown entries always reach the lookup. */
    organizationId?: string;
    field: string;
    value: unknown;
    prevValue?: unknown;
    ts: string;
}

/** One reading as the Bluetooth gateway provenance reads it. */
export interface DevicesBluetoothStatusEntry {
    sourceDeviceListId: number;
    field: string;
    value: unknown;
    ts: string;
}

/** The source devices of a batch and how their metadata was stored. */
export interface DevicesBluetoothStatusContext {
    sourceDevices: readonly DevicesStatusSourceDevice[];
    legacySourceMetadata: boolean;
}

/** How many virtual rows one batch projected or skipped. */
export interface DevicesStatusProjectionResult {
    projected: number;
    skipped: number;
}

/** One status row a Bluetooth gateway reading becomes. */
export interface DevicesBluetoothProjectedStatusRow {
    organizationId: string;
    externalId: string;
    deviceListId: number;
    tsSeconds: number;
    field: string;
    fieldGroup: string;
    value: number;
    prevValue: number;
}

/** What recording one batch of Bluetooth gateway readings produced. */
export interface DevicesBluetoothProvenanceResult {
    recorded: number;
    skipped: number;
    statusRows: DevicesBluetoothProjectedStatusRow[];
    organizationIds: string[];
}
