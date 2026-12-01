// What device-connection asks devices (live device, removal, org binding); app supplies adapter
import type {FullLiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {
    CaptureSensorRows,
    DeviceEventBus,
    DeviceEventJournal,
    DeviceFromHttp,
    DeviceStatusProjection,
    DeviceStatusStream,
    EmitBTHomeDiscoveryResult,
    EmitShellyDiscoveryDone,
    EmitShellyOtaProgress,
    EmitShellyPresenceTrack,
    LifetimeBatch
} from '@modules/devices/public/types/devices.ingress.types';

type DeviceDisconnectRelease = (device: FullLiveDevice) => Promise<void>;

/** What device-connection's waiting room, identity runtime and message handler ask devices. */
export abstract class DeviceConnectionDevices {
    /** The live in-memory device, if any. */
    public abstract getDevice(shellyID: string): FullLiveDevice | undefined;

    /** Removes the live device from memory. */
    public abstract deleteDevice(shellyID: string): unknown;

    /** Records which organization owns each of these devices. */
    public abstract bindDevicesToOrganization(
        externalIds: readonly string[],
        organizationId: string
    ): void;

    /** Tells connected clients that a component changed. */
    public abstract notifyComponentEvent(
        component: string,
        event: string
    ): void;

    /** Waits until the buffered device events are written. */
    public abstract flushDeviceEvents(): Promise<void>;

    /** Sets the hook that runs when a device socket disconnects. */
    public abstract setDisconnectRelease(
        release: DeviceDisconnectRelease | undefined
    ): void;

    /** Every live in-memory device. */
    public abstract getAllDevices(): FullLiveDevice[];

    /** The organization that owns the device, if known. */
    public abstract getDeviceOrg(shellyID: string): string | undefined;

    /** Records a device event in the event journal. */
    public abstract captureDeviceEvent(
        ...args: Parameters<DeviceEventJournal['captureDeviceEvent']>
    ): void;

    /** Records status changes in the event journal. */
    public abstract captureChanges(
        ...args: Parameters<DeviceEventJournal['captureChanges']>
    ): void;

    /** Sends a device event to the backend alert bus. */
    public abstract broadcastDeviceEventForBackend(
        ...args: Parameters<DeviceEventBus['broadcastDeviceEventForBackend']>
    ): void;

    /** Emits a device event to subscribers. */
    public abstract emitDeviceEvent(
        ...args: Parameters<DeviceEventBus['emitDeviceEvent']>
    ): void;

    /** Emits a presence track event. */
    public abstract emitShellyPresenceTrack(
        ...args: Parameters<EmitShellyPresenceTrack>
    ): void;

    public abstract emitBTHomeDiscoveryResult(
        ...args: Parameters<EmitBTHomeDiscoveryResult>
    ): void;

    /** Emits the end of a discovery run. */
    public abstract emitShellyDiscoveryDone(
        ...args: Parameters<EmitShellyDiscoveryDone>
    ): void;

    /** Emits firmware update progress. */
    public abstract emitShellyOtaProgress(
        ...args: Parameters<EmitShellyOtaProgress>
    ): void;

    /** Emits one incoming device message. */
    public abstract emitShellyMessage(
        ...args: Parameters<DeviceEventBus['emitShellyMessage']>
    ): void;

    /** Rows waiting in the lifetime counter buffer. */
    public abstract lifetimeSize(): number;

    /** Takes the whole lifetime counter buffer. */
    public abstract drainLifetime(): LifetimeBatch;

    /** Puts a failed lifetime batch back in front of the buffer. */
    public abstract prependLifetime(batch: LifetimeBatch): void;

    /** Writes one lifetime batch to the database. */
    public abstract flushLifetimeBatch(batch: LifetimeBatch): Promise<void>;

    /** Projects a persisted status batch to the virtual devices. */
    public abstract projectPersistedStatusBatch(
        ...args: Parameters<
            DeviceStatusProjection['projectPersistedStatusBatch']
        >
    ): Promise<void>;

    /** Records sensor rows from a device frame. */
    public abstract captureSensorRows(
        ...args: Parameters<CaptureSensorRows>
    ): ReturnType<CaptureSensorRows>;

    /** Appends a status batch to the status stream. */
    public abstract appendStatusBatch(
        ...args: Parameters<DeviceStatusStream['appendStatusBatch']>
    ): ReturnType<DeviceStatusStream['appendStatusBatch']>;

    /** Appends a status batch to the status stream; never throws. */
    public abstract appendStatusBatchBestEffort(
        ...args: Parameters<DeviceStatusStream['appendStatusBatchBestEffort']>
    ): ReturnType<DeviceStatusStream['appendStatusBatchBestEffort']>;

    /** Adds the device to the live collector; false when it is refused. */
    public abstract registerDevice(device: FullLiveDevice): boolean;

    /** Builds a device by asking it over HTTP. */
    public abstract createDeviceFromHttp(
        ...args: Parameters<DeviceFromHttp>
    ): ReturnType<DeviceFromHttp>;
}
