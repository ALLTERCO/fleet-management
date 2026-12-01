import type {DeviceFence as DevicesDeviceFence} from '@modules/devices/public/types/devices.fence.types';

// The connection that observed a write; devices declares it.
export type DeviceFence = DevicesDeviceFence;

// One device snapshot row handed to the snapshot store.
export interface DeviceSnapshotEntry {
    externalId: string;
    jdoc: unknown;
    fence?: DeviceFence;
    organizationId?: string;
}

// The fenced row and lease counts a fenced write returned.
export interface FencedWrite {
    fencedRows: number;
    fencedLeases: readonly string[];
}

// The fence columns of a fenced SQL call, one entry per connection lease.
export interface FenceColumns {
    p_fence_device: number[];
    p_fence_id: string[];
    p_fence_epoch: Array<number | null>;
    p_fence_lease: string[];
}
