import {Injectable} from '@nestjs/common';

import {BluetoothStatusRouteCache} from '../../modules/virtual-devices/application/services/virtualDevice/bluetoothStatusRouteCache';
import * as deviceListIntegration from '../../modules/virtual-devices/application/services/virtualDevice/deviceListIntegration';

import type {DevicesBluetoothStatusRoutes} from '../../modules/devices/public/ports/devices.bluetoothStatusRoutes.port';
import type {
    BluetoothComponentStatusInput,
    BluetoothStatusRouteOverrides,
    BluetoothStatusRoutes
} from '../../modules/devices/public/types/devices.bluetoothStatusRoutes.types';

/** devices' Bluetooth status routes port over virtual-devices' route cache and projection. */
@Injectable()
export class DevicesRuntimeBluetoothStatusRoutesAdapter
    implements DevicesBluetoothStatusRoutes
{
    public constructor(
        private readonly routeCache: BluetoothStatusRouteCache
    ) {}

    public getBluetoothStatusRoutesForGateway(
        organizationId: string,
        gatewayExternalId: string,
        inventoryVersion: number,
        overrides?: BluetoothStatusRouteOverrides
    ): Promise<BluetoothStatusRoutes> {
        return this.routeCache.getBluetoothStatusRoutesForGateway(
            organizationId,
            gatewayExternalId,
            inventoryVersion,
            overrides
        );
    }

    public __resetBluetoothStatusRouteCacheForTests(): void {
        this.routeCache.__resetBluetoothStatusRouteCacheForTests();
    }

    public projectBluetoothComponentStatus(
        input: BluetoothComponentStatusInput
    ): Record<string, unknown> {
        return deviceListIntegration.projectBluetoothComponentStatus(input);
    }
}
