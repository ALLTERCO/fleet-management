// Plain data of devices' Bluetooth status routes port: the BLU routes a
// gateway has and the inputs of a promoted device's status projection.
import type {BluetoothDeviceDto} from '../../../../types/api/virtualdevice';
import type {
    BluetoothStatusRoute,
    SourceSnapshot
} from './devices.virtualSource.types';

// Loads the BLU routes of the given gateways: gateway external id -> route key -> route.
export type BluetoothStatusRouteLoader = (
    organizationId: string,
    gatewayExternalIds: readonly string[]
) => Promise<Map<string, Map<string, BluetoothStatusRoute>>>;

// One gateway's BLU routes, keyed by route key.
export type BluetoothStatusRoutes = ReadonlyMap<string, BluetoothStatusRoute>;

// What a route lookup may replace; the route cache's own loader when omitted.
export interface BluetoothStatusRouteOverrides {
    load?: BluetoothStatusRouteLoader;
}

// A promoted BLU device and the gateway snapshot its status is read from.
export interface BluetoothComponentStatusInput {
    device: Pick<BluetoothDeviceDto, 'components'>;
    gateway: SourceSnapshot | null;
}
