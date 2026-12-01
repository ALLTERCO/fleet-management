import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';

/** Re-fetch the device: after a reconnect the middleware's reference is stale and every RPC fails instantly. */
export type RegistryDevice = NonNullable<
    ReturnType<DevicesRegistryFacade['getDevice']>
>;
