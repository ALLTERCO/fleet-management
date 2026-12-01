// What devices' runtime asks virtual-devices about promoted BLU devices behind
// a gateway: their status routes and their projected status. Not a Nest token:
// app wiring fills devices' internal slot with it before boot.
import type {
    BluetoothComponentStatusInput,
    BluetoothStatusRouteOverrides,
    BluetoothStatusRoutes
} from '../types/devices.bluetoothStatusRoutes.types';

/** virtual-devices' BLU route cache and status projection calls a gateway makes. */
export abstract class DevicesBluetoothStatusRoutes {
    /** One gateway's BLU routes at its inventory version. */
    public abstract getBluetoothStatusRoutesForGateway(
        organizationId: string,
        gatewayExternalId: string,
        inventoryVersion: number,
        overrides?: BluetoothStatusRouteOverrides
    ): Promise<BluetoothStatusRoutes>;

    /** Clears the BLU route cache (tests only). */
    public abstract __resetBluetoothStatusRouteCacheForTests(): void;

    /** The promoted device's status read from its gateway's status. */
    public abstract projectBluetoothComponentStatus(
        input: BluetoothComponentStatusInput
    ): Record<string, unknown>;
}
