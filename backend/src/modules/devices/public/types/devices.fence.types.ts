// The connection that observed a write. A row without one passes the fence.
export interface DeviceFence {
    id: string;
    epoch: number | null;
    leaseId: string;
}

// What a fenced SQL write reports back: rows it dropped and their leases.
export interface FencedWrite {
    fencedRows: number;
    fencedLeases: readonly string[];
}

// One entry per connection lease, for rows that name their lease (JSON rows).
export interface DeviceFenceArrays {
    p_fence_id: string[];
    p_fence_epoch: (number | null)[];
    p_fence_lease: string[];
}

// One entry per connection lease, as the fenced SQL functions expect.
export interface DeviceFenceColumns extends DeviceFenceArrays {
    p_fence_device: number[];
}
