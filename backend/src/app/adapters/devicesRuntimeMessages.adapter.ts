import {Injectable} from '@nestjs/common';

import {ShellyMessageHandler} from '../../modules/device-connection/application/services/ShellyMessageHandler';
import {DeviceSnapshot} from '../../modules/device-connection/public/deviceConnection.snapshot';

import type {DevicesRuntimeMessages} from '../../modules/devices/public/ports/devices.runtimeMessages.port';
import type {
    RuntimeEnergyRowInput,
    RuntimeMessageDevice,
    RuntimeSnapshotEntry,
    StatusValueInput
} from '../../modules/devices/public/types/devices.runtimeMessages.types';
import type {
    ShellyMessageData,
    ShellyMessageIncoming
} from '../../platform/rpc/types';

/** devices' runtime messages port over device-connection's message handler and snapshot store. */
@Injectable()
export class DevicesRuntimeMessagesAdapter implements DevicesRuntimeMessages {
    public constructor(
        private readonly messageHandler: ShellyMessageHandler,
        private readonly deviceSnapshot: DeviceSnapshot
    ) {}

    public handleMessage(
        shelly: RuntimeMessageDevice,
        res: ShellyMessageIncoming,
        req?: ShellyMessageData
    ): void {
        this.messageHandler.handleMessage(shelly, res, req);
    }

    public enqueueStatusValues(values: readonly StatusValueInput[]): void {
        this.messageHandler.enqueueStatusValues(values);
    }

    public routeEnergyRow(row: RuntimeEnergyRowInput): void {
        this.messageHandler.routeEnergyRow(row);
    }

    public storeBatch(
        entries: ReadonlyArray<RuntimeSnapshotEntry>,
        txId?: number
    ): Promise<unknown> {
        return this.deviceSnapshot.storeBatch(entries, txId);
    }
}
