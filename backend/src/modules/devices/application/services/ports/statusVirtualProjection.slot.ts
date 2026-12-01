// The slot behind devices' status virtual projection port; app wiring fills it before boot.
import type {DevicesStatusVirtualProjection} from '../../../public/ports/devices.statusVirtualProjection.port';
import type {
    DevicesBluetoothProjectedStatusRow,
    DevicesBluetoothProvenanceResult,
    DevicesBluetoothStatusContext,
    DevicesBluetoothStatusEntry,
    DevicesStatusBatch,
    DevicesStatusProjectionEntry,
    DevicesStatusProjectionResult
} from '../../../public/types/devices.statusVirtualProjection.types';

// One slot, filled by app wiring before boot.
const slot: {projection?: DevicesStatusVirtualProjection} = {};

export function setDevicesStatusVirtualProjection(
    projection: DevicesStatusVirtualProjection | undefined
): void {
    slot.projection = projection;
}

function notWired(): Error {
    return new Error('Devices status virtual projection port is not wired');
}

export function projectStatusBatch(
    entries: readonly DevicesStatusProjectionEntry[]
): Promise<DevicesStatusProjectionResult> {
    if (!slot.projection) return Promise.reject(notWired());
    return slot.projection.projectStatusBatch(entries);
}

export function recordBluetoothGatewayStatusBatch(
    entries: readonly DevicesBluetoothStatusEntry[],
    input?: {context?: DevicesBluetoothStatusContext}
): Promise<DevicesBluetoothProvenanceResult> {
    if (!slot.projection) return Promise.reject(notWired());
    return slot.projection.recordBluetoothGatewayStatusBatch(entries, input);
}

export function bluetoothProjectedStatusBatch(
    rows: readonly DevicesBluetoothProjectedStatusRow[]
): DevicesStatusBatch | null {
    if (!slot.projection) throw notWired();
    return slot.projection.bluetoothProjectedStatusBatch(rows);
}
