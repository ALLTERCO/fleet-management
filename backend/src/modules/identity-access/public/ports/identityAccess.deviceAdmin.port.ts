// identity-access's device admin port: the device actions its RPCs run.
// App wiring fills it before boot.
import type {
    IdentityDevice,
    IdentityLoadSavedDevicesOptions
} from '../types/identityAccess.types';

/** Device administration actions identity-access's RPCs run. */
export abstract class DeviceAdmin {
    /** Loads the saved devices; resolves to how many were loaded. */
    public abstract loadSavedDevices(
        options?: IdentityLoadSavedDevicesOptions
    ): Promise<number>;
    /** The connected device, or throws when it is unknown. */
    public abstract getDeviceOrThrow(shellyID: unknown): IdentityDevice;
    /** Runs a device RPC, mapping its failures under the given label. */
    public abstract wrapDeviceRpc<T>(
        label: string,
        fn: () => Promise<T>
    ): Promise<T>;
}
