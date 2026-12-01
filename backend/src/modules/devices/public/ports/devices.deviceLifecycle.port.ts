// What devices' RPC components ask device-connection and alerts-notifications
// when a device is retired, restored, deleted or purged: the retired and
// deleted device set, the waiting-room deny and the alert closing. Not a Nest
// token: app wiring fills devices' internal slot with it before boot.
import type {
    DevicesClosedAlertRow,
    DevicesDeletedDeviceAlertsInput
} from '../types/devices.deviceLifecycle.types';

/** device-connection's and alerts-notifications' lifecycle calls for devices. */
export abstract class DevicesDeviceLifecycle {
    /** The devices of the list that are not retired. Sync, on the list path. */
    public abstract excludeRetired<T extends {shellyID: string}>(
        devices: readonly T[]
    ): T[];

    /** Whether the device is deleted and waiting for its purge. Sync. */
    public abstract isDeleted(externalId: string): boolean;

    /** Hides a device until its purge. Sync. */
    public abstract markDeleted(externalId: string): void;

    /** Hides a retired device from live fleet lists. Sync. */
    public abstract markRetired(externalId: string): void;

    /** Shows a restored device in live fleet lists again. Sync. */
    public abstract markRestored(externalId: string): void;

    /** Denies the device in the waiting room; true when a live device was pending. */
    public abstract denyDevice(id: number, username?: string): Promise<boolean>;

    /** Closes the open alerts of a deleted device in the given transaction. */
    public abstract resolveOpenAlertsForDeletedDevice(
        input: DevicesDeletedDeviceAlertsInput
    ): Promise<DevicesClosedAlertRow[]>;

    /** Announces each closed alert to live listeners. Sync. */
    public abstract emitResolvedAlerts(
        rows: readonly DevicesClosedAlertRow[]
    ): void;
}
