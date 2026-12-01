// Forwarders of the Bluetooth entity members of devices' device-list source
// port; the slot itself lives in deviceListSource.slot. All are sync plain calls
// (entity status runs per row) and throw while the port is not wired.
import {wiredDeviceListSource} from './deviceListSource.slot';

import type {BluetoothDeviceDto} from '../../../../../types/api/virtualdevice';
import type {
    DevicesBluetoothEntity,
    DevicesBluetoothEntityId,
    DevicesBluetoothSnapshotInput
} from '../../../public/types/devices.virtualDeviceList.types';
import type {SourceSnapshot} from '../../../public/types/devices.virtualSource.types';

export function bluetoothDeviceSnapshot(
    input: DevicesBluetoothSnapshotInput
): SourceSnapshot {
    return wiredDeviceListSource().bluetoothDeviceSnapshot(input);
}

export function parseBluetoothEntityId(
    id: string
): DevicesBluetoothEntityId | null {
    return wiredDeviceListSource().parseBluetoothEntityId(id);
}

export function bluetoothEntityGetResponse(
    entityId: string,
    device: BluetoothDeviceDto,
    online: boolean
): DevicesBluetoothEntity | null {
    return wiredDeviceListSource().bluetoothEntityGetResponse(
        entityId,
        device,
        online
    );
}

export function bluetoothEntityListItems(
    device: BluetoothDeviceDto,
    gatewayPresence: string | null,
    online: boolean
): DevicesBluetoothEntity[] {
    return wiredDeviceListSource().bluetoothEntityListItems(
        device,
        gatewayPresence,
        online
    );
}

export function bluetoothEntityStatusFrom(
    entityId: string,
    projectedStatus: Record<string, unknown>
): Record<string, unknown> {
    return wiredDeviceListSource().bluetoothEntityStatusFrom(
        entityId,
        projectedStatus
    );
}
