import type {DeviceOwnershipLease} from '@platform/redis/ports';

export type DeviceRuntimeOwnershipLease = DeviceOwnershipLease & {
    // PostgreSQL connection epoch; absent when the claim did not reach it.
    epoch?: number;
};

export interface FencedWrite {
    fencedRows: number;
    fencedLeases: readonly string[];
}
