// What energy takes from the write fence; each method forwards, no state
import {Injectable} from '@nestjs/common';

import {
    DeviceConnectionFence,
    fenceColumns,
    fenceParams,
    fenceWrites,
    isDeviceFence,
    readFencedWrite
} from '../../application/services/deviceConnectionFence';

import type {
    DeviceFence,
    FenceColumns,
    FencedWrite
} from '../types/deviceConnection.types';

@Injectable()
export class DeviceConnectionFenceFacade {
    public constructor(
        private readonly connectionFence: DeviceConnectionFence
    ) {}

    /** The fence of the connection that currently owns the device, if any. */
    public deviceFence(shellyID: string): DeviceFence | undefined {
        return this.connectionFence.deviceFence(shellyID);
    }

    /** The same fence found by the device.list id. */
    public deviceFenceById(deviceListId: number): DeviceFence | undefined {
        return this.connectionFence.deviceFenceById(deviceListId);
    }

    /** Counts a fenced write's refused rows and closes the stale owner when enforcing. */
    public settleFencedWrite(path: string, result: FencedWrite): void {
        this.connectionFence.settleFencedWrite(path, result);
    }

    /** Whether writes carry the connection fence (the fence mode is not off). */
    public fenceWrites(): boolean {
        return fenceWrites();
    }

    /** The enforce flag and grace window a fenced write passes the database. */
    public fenceParams(): {p_enforce: boolean; p_grace_ms: number} {
        return fenceParams();
    }

    /** One entry per connection lease, as the fenced SQL functions expect. */
    public fenceColumns(
        entries: Iterable<{device: number; fence: DeviceFence | undefined}>
    ): FenceColumns {
        return fenceColumns(entries);
    }

    /** The fenced row and lease counts a fenced write returned. */
    public readFencedWrite(
        row: Record<string, unknown> | undefined
    ): FencedWrite {
        return readFencedWrite(row);
    }

    /** Whether a value read back from a stream entry is a fence. */
    public isDeviceFence(value: unknown): value is DeviceFence {
        return isDeviceFence(value);
    }
}
