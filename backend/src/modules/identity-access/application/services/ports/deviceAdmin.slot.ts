// The slot behind identity-access's device admin port; app wiring fills it before boot.
import type {DeviceAdmin} from '../../../public/ports/identityAccess.deviceAdmin.port';
import type {
    IdentityDevice,
    IdentityLoadSavedDevicesOptions
} from '../../../public/types/identityAccess.types';

// One slot, filled by app wiring before boot.
const slot: {admin?: DeviceAdmin} = {};

export function setDeviceAdmin(admin: DeviceAdmin | undefined): void {
    slot.admin = admin;
}

/** Loads the saved devices; rejects while unset. */
export function loadSavedDevices(
    options?: IdentityLoadSavedDevicesOptions
): Promise<number> {
    return slot.admin
        ? slot.admin.loadSavedDevices(options)
        : Promise.reject(new Error('device_admin_unset'));
}

/** The connected device; throws while unset. */
export function getDeviceOrThrow(shellyID: unknown): IdentityDevice {
    if (!slot.admin) throw new Error('device_admin_unset');
    return slot.admin.getDeviceOrThrow(shellyID);
}

/** Runs a device RPC under the label; rejects without running fn while unset. */
export function wrapDeviceRpc<T>(
    label: string,
    fn: () => Promise<T>
): Promise<T> {
    return slot.admin
        ? slot.admin.wrapDeviceRpc(label, fn)
        : Promise.reject(new Error('device_admin_unset'));
}
