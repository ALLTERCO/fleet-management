// The slot behind devices' Bluetooth telemetry port; app wiring fills it
// before boot.
import type {DevicesBluetoothTelemetry} from '../../../public/ports/devices.bluetoothTelemetry.port';
import type {
    BluetoothEventTargetInput,
    BluetoothGatewayIdentity,
    BluetoothTelemetryRoutingInput,
    BluetoothTelemetryRoutingResult,
    BluetoothTelemetryTarget,
    GatewayIdentityInput
} from '../../../public/types/devices.bluetoothTelemetry.types';

// One slot, filled by app wiring before boot.
const slot: {telemetry?: DevicesBluetoothTelemetry} = {};

const NOT_WIRED = 'Devices Bluetooth telemetry port is not wired';

export function setDevicesBluetoothTelemetry(
    telemetry: DevicesBluetoothTelemetry | undefined
): void {
    slot.telemetry = telemetry;
}

function wired(): DevicesBluetoothTelemetry {
    if (!slot.telemetry) {
        throw new Error(NOT_WIRED);
    }
    return slot.telemetry;
}

export function bluetoothEventTarget(
    input: BluetoothEventTargetInput
): BluetoothTelemetryTarget {
    return wired().bluetoothEventTarget(input);
}

export function gatewayIdentity(
    input: GatewayIdentityInput
): BluetoothGatewayIdentity | null {
    return wired().gatewayIdentity(input);
}

export function routeBluetoothTelemetry(
    input: BluetoothTelemetryRoutingInput
): Promise<BluetoothTelemetryRoutingResult> {
    return slot.telemetry
        ? slot.telemetry.routeBluetoothTelemetry(input)
        : Promise.reject(new Error(NOT_WIRED));
}

export function telemetryTargetKey(target: BluetoothTelemetryTarget): string {
    return wired().telemetryTargetKey(target);
}
