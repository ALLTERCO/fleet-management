// Writers import this, not deviceIdentityRuntime, to avoid an import cycle
import {Injectable} from '@nestjs/common';
import {type DeviceOwnershipFenceMode, tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';

import type {DeviceFence} from '../../public/types/deviceConnection.types';
import type {
    DeviceRuntimeOwnershipLease,
    FencedWrite
} from '../types/deviceConnectionFence.types';

// Writers outside the module still take the fence type from here.

interface FenceArrays {
    p_fence_id: string[];
    p_fence_epoch: (number | null)[];
    p_fence_lease: string[];
}

interface FenceColumns extends FenceArrays {
    p_fence_device: number[];
}

export function fenceMode(): DeviceOwnershipFenceMode {
    return tuning.deviceIngress.ownershipFenceMode;
}

export function fenceWrites(): boolean {
    return fenceMode() !== 'off';
}

export function fenceParams(): {p_enforce: boolean; p_grace_ms: number} {
    return {
        p_enforce: fenceMode() === 'enforce',
        p_grace_ms: tuning.deviceIngress.factLateGraceMs
    };
}

// A fence read back from a stream entry.
export function isDeviceFence(value: unknown): value is DeviceFence {
    if (!value || typeof value !== 'object') return false;
    const fence = value as Partial<DeviceFence>;
    return (
        typeof fence.id === 'string' &&
        fence.id.length > 0 &&
        typeof fence.leaseId === 'string' &&
        (fence.epoch === null || Number.isSafeInteger(fence.epoch))
    );
}

// One entry per connection lease, for rows that name their lease (JSON rows).
export function fenceArrays(
    fences: Iterable<DeviceFence | undefined>
): FenceArrays {
    const {p_fence_id, p_fence_epoch, p_fence_lease} = fenceColumns(
        [...fences].map((fence) => ({device: 0, fence}))
    );
    return {p_fence_id, p_fence_epoch, p_fence_lease};
}

// One entry per connection lease, as the fenced SQL functions expect.
export function fenceColumns(
    entries: Iterable<{device: number; fence: DeviceFence | undefined}>
): FenceColumns {
    const columns: FenceColumns = {
        p_fence_device: [],
        p_fence_id: [],
        p_fence_epoch: [],
        p_fence_lease: []
    };
    const seen = new Set<string>();
    for (const {device, fence} of entries) {
        if (!fence || seen.has(fence.leaseId)) continue;
        seen.add(fence.leaseId);
        columns.p_fence_device.push(device);
        columns.p_fence_id.push(fence.id);
        columns.p_fence_epoch.push(fence.epoch);
        columns.p_fence_lease.push(fence.leaseId);
    }
    return columns;
}

// Fenced SQL drops all rows of a fenced device, so reconnects between flushes write apart
export function leaseGroups(
    devices: readonly number[],
    fences: ReadonlyArray<DeviceFence | undefined>
): number[][] {
    const groups: {rows: number[]; lease: Map<number, string | undefined>}[] =
        [];
    devices.forEach((device, row) => {
        const lease = fences[row]?.leaseId;
        let group = groups.find(
            (g) => !g.lease.has(device) || g.lease.get(device) === lease
        );
        if (!group) {
            group = {rows: [], lease: new Map()};
            groups.push(group);
        }
        group.lease.set(device, lease);
        group.rows.push(row);
    });
    return groups.map((g) => g.rows);
}

export function readFencedWrite(
    row: Record<string, unknown> | undefined
): FencedWrite {
    const leases = row?.fenced_leases;
    return {
        fencedRows: Number(row?.fenced_rows ?? 0),
        fencedLeases: Array.isArray(leases) ? leases.map(String) : []
    };
}

/** What DeviceConnectionFence offers its takers. */
interface DeviceConnectionFenceContract
    extends Pick<
        DeviceConnectionFence,
        | 'ownedDeviceLeases'
        | 'noteBoundLease'
        | 'noteRestoredEpoch'
        | 'deviceFence'
        | 'deviceFenceById'
        | 'writeLeaseGroups'
        | 'onFencedLeases'
        | 'settleFencedWrite'
    > {}

@Injectable()
export class DeviceConnectionFence implements DeviceConnectionFenceContract {
    readonly ownedDeviceLeases = new Map<string, DeviceRuntimeOwnershipLease>();

    // Outlives release so late writes of a closed connection still carry its stale lease
    private readonly boundFences = new Map<string, DeviceFence>();

    // EM and lifetime rows name only the device.list id.
    private readonly shellyIdByDeviceId = new Map<number, string>();

    private closeFencedLeases: (leaseIds: ReadonlySet<string>) => void =
        () => {};

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    noteBoundLease(
        deviceListId: number,
        lease: DeviceRuntimeOwnershipLease
    ): void {
        this.boundFences.set(lease.shellyID, {
            id: lease.shellyID,
            epoch: lease.epoch ?? null,
            leaseId: lease.leaseId
        });
        if (Number.isInteger(deviceListId) && deviceListId > 0) {
            this.shellyIdByDeviceId.set(deviceListId, lease.shellyID);
        }
    }

    // Rows already queued share this fence object, so they carry the restored epoch too
    noteRestoredEpoch(lease: DeviceRuntimeOwnershipLease): void {
        const fence = this.boundFences.get(lease.shellyID);
        if (fence?.leaseId === lease.leaseId) fence.epoch = lease.epoch ?? null;
    }

    deviceFence(shellyID: string): DeviceFence | undefined {
        return fenceWrites() ? this.boundFences.get(shellyID) : undefined;
    }

    deviceFenceById(deviceListId: number): DeviceFence | undefined {
        const shellyID = this.shellyIdByDeviceId.get(deviceListId);
        return shellyID === undefined ? undefined : this.deviceFence(shellyID);
    }

    // One fenced call per lease group; every column is row-aligned with p_device.
    async writeLeaseGroups(
        call: (
            method: string,
            params: Record<string, unknown>
        ) => Promise<unknown>,
        method: string,
        path: string,
        rows: {p_device: readonly number[]} & Record<
            string,
            readonly unknown[]
        >,
        fences: ReadonlyArray<DeviceFence | undefined>,
        params: Record<string, unknown>
    ): Promise<Record<string, unknown>[]> {
        const results: Record<string, unknown>[] = [];
        for (const group of leaseGroups(rows.p_device, fences)) {
            const picked = Object.fromEntries(
                Object.entries(rows).map(([key, column]) => [
                    key,
                    group.map((i) => column[i])
                ])
            );
            const result = (await call(method, {
                ...picked,
                ...fenceColumns(
                    group.map((i) => ({
                        device: rows.p_device[i],
                        fence: fences[i]
                    }))
                ),
                ...params
            })) as {rows?: Record<string, unknown>[]} | undefined;
            const row = result?.rows?.[0];
            this.settleFencedWrite(path, readFencedWrite(row));
            results.push(row ?? {});
        }
        return results;
    }

    onFencedLeases(close: (leaseIds: ReadonlySet<string>) => void): void {
        this.closeFencedLeases = close;
    }

    // Fenced rows are counted on every path; only enforce closes the stale owner.
    settleFencedWrite(path: string, result: FencedWrite): void {
        if (result.fencedRows > 0) {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_write_fenced_total',
                {path},
                result.fencedRows
            );
        }
        if (fenceMode() === 'enforce' && result.fencedLeases.length > 0) {
            this.closeFencedLeases(new Set(result.fencedLeases));
        }
    }
}
