import {Injectable} from '@nestjs/common';

import {
    BluetoothTelemetryRouter,
    bluetoothEventTarget,
    gatewayIdentity,
    telemetryTargetKey
} from '../../modules/virtual-devices/application/services/virtualDevice/bluetoothTelemetryRouter';

import type {DevicesBluetoothTelemetry} from '../../modules/devices/public/ports/devices.bluetoothTelemetry.port';
import type {
    BluetoothEventTargetInput,
    BluetoothGatewayIdentity,
    BluetoothTelemetryRoutingInput,
    BluetoothTelemetryRoutingResult,
    BluetoothTelemetryTarget,
    GatewayIdentityInput
} from '../../modules/devices/public/types/devices.bluetoothTelemetry.types';

/** devices' Bluetooth telemetry port over virtual-devices' telemetry router. */
@Injectable()
export class DevicesRuntimeBluetoothTelemetryAdapter
    implements DevicesBluetoothTelemetry
{
    public constructor(private readonly router: BluetoothTelemetryRouter) {}

    public bluetoothEventTarget(
        input: BluetoothEventTargetInput
    ): BluetoothTelemetryTarget {
        return bluetoothEventTarget(input);
    }

    public gatewayIdentity(
        input: GatewayIdentityInput
    ): BluetoothGatewayIdentity | null {
        return gatewayIdentity(input);
    }

    public routeBluetoothTelemetry(
        input: BluetoothTelemetryRoutingInput
    ): Promise<BluetoothTelemetryRoutingResult> {
        return this.router.routeBluetoothTelemetry(input);
    }

    public telemetryTargetKey(target: BluetoothTelemetryTarget): string {
        return telemetryTargetKey(target);
    }
}
