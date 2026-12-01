// What devices' runtime asks device-connection while a device talks: handle a
// frame, queue status values, route an energy row and store a snapshot. Not a
// Nest token: app wiring fills devices' internal slot with it before boot.
import type {
    ShellyMessageData,
    ShellyMessageIncoming
} from '../../../../platform/rpc/types';
import type {
    RuntimeEnergyRowInput,
    RuntimeMessageDevice,
    RuntimeSnapshotEntry,
    StatusValueInput
} from '../types/devices.runtimeMessages.types';

/** device-connection's message handler and snapshot store calls a device makes. */
export abstract class DevicesRuntimeMessages {
    /** Handles one incoming frame of the device. */
    public abstract handleMessage(
        shelly: RuntimeMessageDevice,
        res: ShellyMessageIncoming,
        req?: ShellyMessageData
    ): void;

    /** Queues numeric status values for the status timeline. */
    public abstract enqueueStatusValues(
        values: readonly StatusValueInput[]
    ): void;

    /** Routes one reading into the energy pipeline. */
    public abstract routeEnergyRow(row: RuntimeEnergyRowInput): void;

    /** Stores device snapshots; resolves with the store's result. */
    public abstract storeBatch(
        entries: ReadonlyArray<RuntimeSnapshotEntry>,
        txId?: number
    ): Promise<unknown>;
}
