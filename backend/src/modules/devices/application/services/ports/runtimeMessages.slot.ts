// The slot behind devices' runtime messages port; app wiring fills it before
// boot. Not re-exported from devices.module.ts: it names AbstractDevice.
import type {
    ShellyMessageData,
    ShellyMessageIncoming
} from '../../../../../platform/rpc/types';
import type {DevicesRuntimeMessages} from '../../../public/ports/devices.runtimeMessages.port';
import type {
    RuntimeEnergyRowInput,
    RuntimeMessageDevice,
    RuntimeSnapshotEntry,
    StatusValueInput
} from '../../../public/types/devices.runtimeMessages.types';

// One slot, filled by app wiring before boot.
const slot: {messages?: DevicesRuntimeMessages} = {};

const NOT_WIRED = 'Devices runtime messages port is not wired';

export function setDevicesRuntimeMessages(
    messages: DevicesRuntimeMessages | undefined
): void {
    slot.messages = messages;
}

function wired(): DevicesRuntimeMessages {
    if (!slot.messages) {
        throw new Error(NOT_WIRED);
    }
    return slot.messages;
}

export function handleMessage(
    shelly: RuntimeMessageDevice,
    res: ShellyMessageIncoming,
    req?: ShellyMessageData
): void {
    wired().handleMessage(shelly, res, req);
}

export function enqueueStatusValues(values: readonly StatusValueInput[]): void {
    wired().enqueueStatusValues(values);
}

export function routeEnergyRow(row: RuntimeEnergyRowInput): void {
    wired().routeEnergyRow(row);
}

export function storeBatch(
    entries: ReadonlyArray<RuntimeSnapshotEntry>,
    txId?: number
): Promise<unknown> {
    return slot.messages
        ? slot.messages.storeBatch(entries, txId)
        : Promise.reject(new Error(NOT_WIRED));
}
