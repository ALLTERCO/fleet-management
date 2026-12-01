// device-connection functions for other modules; each method forwards, no state
import {Injectable} from '@nestjs/common';

import {DeviceSnapshot} from '../../adapters/repositories/deviceSnapshot/deviceSnapshot.repository';
import {
    DeviceConnectionFence,
    fenceParams,
    fenceWrites,
    readFencedWrite
} from '../../application/services/deviceConnectionFence';
import {SessionProof} from '../../application/services/deviceIngress/sessionProof';
import {RetiredDevices} from '../../application/services/retiredDevices';

import type {FencedWrite} from '../../application/types/deviceConnectionFence.types';
import type {
    DeviceFence,
    DeviceSnapshotEntry
} from '../types/deviceConnection.types';

/** What other modules take from device-connection. */
@Injectable()
export class DeviceConnectionFacade {
    public constructor(
        private readonly retiredDevices: RetiredDevices,
        private readonly sessionProof: SessionProof,
        private readonly deviceSnapshot: DeviceSnapshot,
        private readonly connectionFence: DeviceConnectionFence
    ) {}

    /** Saves a batch of device snapshots; a stale connection's save is fenced. */
    public async storeBatch(
        entries: ReadonlyArray<DeviceSnapshotEntry>,
        txId?: number
    ): Promise<void> {
        await this.deviceSnapshot.storeBatch(entries, txId);
    }

    /** The fence of the connection that currently owns the device, if any. */
    public deviceFence(shellyID: string): DeviceFence | undefined {
        return this.connectionFence.deviceFence(shellyID);
    }

    /** Whether writes carry the connection fence (the fence mode is not off). */
    public fenceWrites(): boolean {
        return fenceWrites();
    }

    /** The enforce flag and grace window a fenced write passes the database. */
    public fenceParams(): {p_enforce: boolean; p_grace_ms: number} {
        return fenceParams();
    }

    /** The fenced row and lease counts a fenced write returned. */
    public readFencedWrite(
        row: Record<string, unknown> | undefined
    ): FencedWrite {
        return readFencedWrite(row);
    }

    /** Counts a fenced write's refused rows and closes the stale owner when enforcing. */
    public settleFencedWrite(path: string, result: FencedWrite): void {
        this.connectionFence.settleFencedWrite(path, result);
    }

    /** Closes the device's live socket with the reason; false when none is open. */
    public closeDeviceSession(shellyID: string, reason: string): boolean {
        return this.sessionProof.closeDeviceSession(shellyID, reason);
    }

    /** Hides a retired device from live fleet lists. */
    public markRetired(externalId: string): void {
        this.retiredDevices.markRetired(externalId);
    }

    /** Shows a restored device in live fleet lists again. */
    public markRestored(externalId: string): void {
        this.retiredDevices.markRestored(externalId);
    }

    /** Marks a device deleted (and hidden) until its purge. */
    public markDeleted(externalId: string, atMs = Date.now()): void {
        this.retiredDevices.markDeleted(externalId, atMs);
    }

    /** Whether the device is deleted and waiting for its purge. */
    public isDeleted(externalId: string): boolean {
        return this.retiredDevices.isDeleted(externalId);
    }

    /** The devices of the list that are not retired. */
    public excludeRetired<T extends {shellyID: string}>(
        devices: readonly T[]
    ): T[] {
        return this.retiredDevices.excludeRetired(devices);
    }
}
