import type {BluetoothRouteCachePort} from '../../../../platform/redis/ports';
import type {BluetoothStatusRouteLoader as DevicesBluetoothStatusRouteLoader} from '../../../devices/public/types/devices.bluetoothStatusRoutes.types';
import type {BluetoothTelemetryTarget as DevicesBluetoothTelemetryTarget} from '../../../devices/public/types/devices.bluetoothTelemetry.types';
import type {BluetoothStatusRoute as DevicesBluetoothStatusRoute} from '../../../devices/public/types/devices.virtualSource.types';

// One promoted BLU device as seen through one gateway, used to route telemetry.
export type BluetoothStatusRoute = DevicesBluetoothStatusRoute;

// Loads the BLU routes of the given gateways: gateway external id -> route key -> route.
export type BluetoothStatusRouteLoader = DevicesBluetoothStatusRouteLoader;

// One gateway's BLU routes, keyed by route key.
export type BluetoothStatusRoutes = ReadonlyMap<string, BluetoothStatusRoute>;

// One gateway whose BLU routes are wanted, at its current inventory version.
export interface BluetoothGatewayRouteRequest {
    organizationId: string;
    gatewayExternalId: string;
    inventoryVersion: number;
}

// Where the BLU route cache reads from: the shared cache and the database loader.
export interface BluetoothStatusRouteCacheDeps {
    shared: BluetoothRouteCachePort;
    load: BluetoothStatusRouteLoader;
}

// One BLU component sample to route from a gateway to its virtual device.
export type BluetoothTelemetryTarget = DevicesBluetoothTelemetryTarget;
