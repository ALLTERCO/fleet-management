// The slot behind devices' device fence port; app wiring fills it before boot.
import type {DevicesDeviceFence} from '../../../public/ports/devices.fence.port';
import type {
    DeviceFence,
    DeviceFenceArrays,
    DeviceFenceColumns,
    FencedWrite
} from '../../../public/types/devices.fence.types';

// One slot, filled by app wiring before boot.
const slot: {fence?: DevicesDeviceFence} = {};

export function setDevicesDeviceFence(
    fence: DevicesDeviceFence | undefined
): void {
    slot.fence = fence;
}

function wired(): DevicesDeviceFence {
    if (!slot.fence) {
        throw new Error('Devices device fence port is not wired');
    }
    return slot.fence;
}

export function deviceFence(shellyID: string): DeviceFence | undefined {
    return wired().deviceFence(shellyID);
}

export function deviceFenceById(deviceListId: number): DeviceFence | undefined {
    return wired().deviceFenceById(deviceListId);
}

export function isDeviceFence(value: unknown): value is DeviceFence {
    return wired().isDeviceFence(value);
}

export function fenceWrites(): boolean {
    return wired().fenceWrites();
}

export function fenceParams(): {p_enforce: boolean; p_grace_ms: number} {
    return wired().fenceParams();
}

export function fenceArrays(
    fences: Iterable<DeviceFence | undefined>
): DeviceFenceArrays {
    return wired().fenceArrays(fences);
}

export function fenceColumns(
    entries: Iterable<{device: number; fence: DeviceFence | undefined}>
): DeviceFenceColumns {
    return wired().fenceColumns(entries);
}

export function readFencedWrite(
    row: Record<string, unknown> | undefined
): FencedWrite {
    return wired().readFencedWrite(row);
}

export function settleFencedWrite(path: string, result: FencedWrite): void {
    wired().settleFencedWrite(path, result);
}

export function writeLeaseGroups(
    call: (method: string, params: Record<string, unknown>) => Promise<unknown>,
    method: string,
    path: string,
    rows: {p_device: readonly number[]} & Record<string, readonly unknown[]>,
    fences: ReadonlyArray<DeviceFence | undefined>,
    params: Record<string, unknown>
): Promise<Record<string, unknown>[]> {
    return wired().writeLeaseGroups(call, method, path, rows, fences, params);
}
