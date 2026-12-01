import {Injectable} from '@nestjs/common';

import {
    BluetoothProvenance,
    bluetoothProjectedStatusBatch
} from '../../modules/virtual-devices/application/services/virtualDevice/bluetoothProvenance';
import {HistoryProjection} from '../../modules/virtual-devices/application/services/virtualDevice/historyProjection';

import type {DevicesStatusVirtualProjection} from '../../modules/devices/public/ports/devices.statusVirtualProjection.port';
import type {
    DevicesBluetoothProjectedStatusRow,
    DevicesBluetoothProvenanceResult,
    DevicesBluetoothStatusContext,
    DevicesBluetoothStatusEntry,
    DevicesStatusBatch,
    DevicesStatusProjectionEntry,
    DevicesStatusProjectionResult
} from '../../modules/devices/public/types/devices.statusVirtualProjection.types';

/** devices' status virtual projection port over virtual-devices' history projection and Bluetooth provenance. */
@Injectable()
export class DevicesStatusVirtualProjectionAdapter
    implements DevicesStatusVirtualProjection
{
    public constructor(
        private readonly provenance: BluetoothProvenance,
        private readonly historyProjection: HistoryProjection
    ) {}

    public projectStatusBatch(
        entries: readonly DevicesStatusProjectionEntry[]
    ): Promise<DevicesStatusProjectionResult> {
        return this.historyProjection.projectStatusBatch(entries);
    }

    public recordBluetoothGatewayStatusBatch(
        entries: readonly DevicesBluetoothStatusEntry[],
        input?: {context?: DevicesBluetoothStatusContext}
    ): Promise<DevicesBluetoothProvenanceResult> {
        return this.provenance.recordBluetoothGatewayStatusBatch(
            entries,
            input
        );
    }

    public bluetoothProjectedStatusBatch(
        rows: readonly DevicesBluetoothProjectedStatusRow[]
    ): DevicesStatusBatch | null {
        return bluetoothProjectedStatusBatch(rows);
    }
}
