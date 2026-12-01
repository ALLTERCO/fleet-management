// What the facade reads from the live device registry and the event
// distributor. An abstract class so it is also its Nest token; devices binds it
// to the adapter in services/devicesLiveSource.service.ts.
import type {Caller} from '../../../../platform/rpc/Caller';
import type {json_rpc_event} from '../../../../platform/rpc/types';
import type {ConnectedDevice} from '../types/devices.types';

/** The live device lookups and event subscription behind the facade. */
export abstract class DevicesLiveSource {
    /** The connected device; undefined when offline or unknown. */
    public abstract getDevice(shellyID: string): ConnectedDevice | undefined;

    /** The organization that owns the device; undefined when none. */
    public abstract getDeviceOrg(shellyID: string): string | undefined;

    /** Subscribes the callback to one event; returns the subscription id. */
    public abstract addEventListener(
        sender: Caller,
        eventName: string,
        options: Record<string, never>,
        cb: (event: json_rpc_event) => void
    ): number;

    /** Drops one subscription. */
    public abstract removeEventListener(id: number, eventName: string): void;
}
