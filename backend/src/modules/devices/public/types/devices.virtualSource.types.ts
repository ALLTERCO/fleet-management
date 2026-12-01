import type {BluetoothSourceComponentDto} from '../../../../types/api/virtualdevice';

// Plain data devices reads about virtual devices and promoted BLU sources.
// Devices owns them; virtual-devices' public types export the same names.

/** One promoted BLU device as seen through one gateway, used to route telemetry. */
export interface BluetoothStatusRoute {
    deviceListId: number;
    externalId: string;
    organizationId: string;
    transportId: string;
    primary: boolean;
    components: BluetoothSourceComponentDto[];
    modelId: string | null;
    productName: string | null;
    bleAddress: string | null;
}

/** Presence and last status of one source device. */
export interface SourceSnapshot {
    presence: 'online' | 'offline' | 'pending';
    status: Record<string, unknown> | null;
}

/** Canonical retained store a virtual role reads its history from. */
export type VirtualRoleHistorySeries =
    | 'status'
    | 'sensor_numeric'
    | 'sensor_event'
    | 'energy';
