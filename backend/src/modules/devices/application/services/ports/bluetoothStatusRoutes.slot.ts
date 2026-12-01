// The slot behind devices' Bluetooth status routes port; app wiring fills it
// before boot.
import type {DevicesBluetoothStatusRoutes} from '../../../public/ports/devices.bluetoothStatusRoutes.port';
import type {
    BluetoothComponentStatusInput,
    BluetoothStatusRouteOverrides,
    BluetoothStatusRoutes
} from '../../../public/types/devices.bluetoothStatusRoutes.types';

// One slot, filled by app wiring before boot.
const slot: {routes?: DevicesBluetoothStatusRoutes} = {};

const NOT_WIRED = 'Devices Bluetooth status routes port is not wired';

export function setDevicesBluetoothStatusRoutes(
    routes: DevicesBluetoothStatusRoutes | undefined
): void {
    slot.routes = routes;
}

function wired(): DevicesBluetoothStatusRoutes {
    if (!slot.routes) {
        throw new Error(NOT_WIRED);
    }
    return slot.routes;
}

export function getBluetoothStatusRoutesForGateway(
    organizationId: string,
    gatewayExternalId: string,
    inventoryVersion: number,
    overrides?: BluetoothStatusRouteOverrides
): Promise<BluetoothStatusRoutes> {
    return slot.routes
        ? slot.routes.getBluetoothStatusRoutesForGateway(
              organizationId,
              gatewayExternalId,
              inventoryVersion,
              overrides
          )
        : Promise.reject(new Error(NOT_WIRED));
}

export function __resetBluetoothStatusRouteCacheForTests(): void {
    wired().__resetBluetoothStatusRouteCacheForTests();
}

export function projectBluetoothComponentStatus(
    input: BluetoothComponentStatusInput
): Record<string, unknown> {
    return wired().projectBluetoothComponentStatus(input);
}
