import {Injectable} from '@nestjs/common';

import {
    DeviceConnectionFence,
    fenceArrays,
    fenceColumns,
    fenceParams,
    fenceWrites,
    isDeviceFence,
    readFencedWrite
} from '../../modules/device-connection/application/services/deviceConnectionFence';
import {DevicesDeviceFence} from '../../modules/devices/public/ports/devices.fence.port';

import type {
    DeviceFence,
    DeviceFenceArrays,
    DeviceFenceColumns,
    FencedWrite
} from '../../modules/devices/public/types/devices.fence.types';

/** devices' device fence port over device-connection's fence helpers. */
@Injectable()
export class DevicesConnectionDeviceFenceAdapter implements DevicesDeviceFence {
    public constructor(
        private readonly connectionFence: DeviceConnectionFence
    ) {}

    public deviceFence(shellyID: string): DeviceFence | undefined {
        return this.connectionFence.deviceFence(shellyID);
    }

    public deviceFenceById(deviceListId: number): DeviceFence | undefined {
        return this.connectionFence.deviceFenceById(deviceListId);
    }

    public isDeviceFence(value: unknown): value is DeviceFence {
        return isDeviceFence(value);
    }

    public fenceWrites(): boolean {
        return fenceWrites();
    }

    public fenceParams(): {p_enforce: boolean; p_grace_ms: number} {
        return fenceParams();
    }

    public fenceArrays(
        fences: Iterable<DeviceFence | undefined>
    ): DeviceFenceArrays {
        return fenceArrays(fences);
    }

    public fenceColumns(
        entries: Iterable<{device: number; fence: DeviceFence | undefined}>
    ): DeviceFenceColumns {
        return fenceColumns(entries);
    }

    public readFencedWrite(
        row: Record<string, unknown> | undefined
    ): FencedWrite {
        return readFencedWrite(row);
    }

    public settleFencedWrite(path: string, result: FencedWrite): void {
        this.connectionFence.settleFencedWrite(path, result);
    }

    public writeLeaseGroups(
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
        return this.connectionFence.writeLeaseGroups(
            call,
            method,
            path,
            rows,
            fences,
            params
        );
    }
}
