// What devices' status projection asks virtual-devices for when it projects
// persisted status into virtual and Bluetooth history. Not a Nest token: app
// wiring fills devices' internal slot with it before boot.
import type {
    DevicesBluetoothProjectedStatusRow,
    DevicesBluetoothProvenanceResult,
    DevicesBluetoothStatusContext,
    DevicesBluetoothStatusEntry,
    DevicesStatusBatch,
    DevicesStatusProjectionEntry,
    DevicesStatusProjectionResult
} from '../types/devices.statusVirtualProjection.types';

/** Virtual and Bluetooth history projection of one persisted status batch. */
export abstract class DevicesStatusVirtualProjection {
    /** Writes the virtual history rows the batch feeds. */
    public abstract projectStatusBatch(
        entries: readonly DevicesStatusProjectionEntry[]
    ): Promise<DevicesStatusProjectionResult>;

    /** Records Bluetooth gateway readings; returns the status rows they became. */
    public abstract recordBluetoothGatewayStatusBatch(
        entries: readonly DevicesBluetoothStatusEntry[],
        input?: {context?: DevicesBluetoothStatusContext}
    ): Promise<DevicesBluetoothProvenanceResult>;

    /** The status batch of the Bluetooth rows, or null when there are none. */
    public abstract bluetoothProjectedStatusBatch(
        rows: readonly DevicesBluetoothProjectedStatusRow[]
    ): DevicesStatusBatch | null;
}
