// What devices' runtime asks virtual-devices about BLU telemetry a gateway
// reports: name a sample, identify the gateway and route samples to their
// virtual devices. Not a Nest token: app wiring fills devices' internal slot
// with it before boot.
import type {
    BluetoothEventTargetInput,
    BluetoothGatewayIdentity,
    BluetoothTelemetryRoutingInput,
    BluetoothTelemetryRoutingResult,
    BluetoothTelemetryTarget,
    GatewayIdentityInput
} from '../types/devices.bluetoothTelemetry.types';

/** virtual-devices' Bluetooth telemetry router calls a gateway device makes. */
export abstract class DevicesBluetoothTelemetry {
    /** Names one BTHome event sensor value the same way on every gateway. */
    public abstract bluetoothEventTarget(
        input: BluetoothEventTargetInput
    ): BluetoothTelemetryTarget;

    /** The gateway with its organization; null when it has none. */
    public abstract gatewayIdentity(
        input: GatewayIdentityInput
    ): BluetoothGatewayIdentity | null;

    /** Routes samples to their virtual devices, suppressing other gateways' copies. */
    public abstract routeBluetoothTelemetry(
        input: BluetoothTelemetryRoutingInput
    ): Promise<BluetoothTelemetryRoutingResult>;

    /** The key a sample has in the routing result. */
    public abstract telemetryTargetKey(
        target: BluetoothTelemetryTarget
    ): string;
}
