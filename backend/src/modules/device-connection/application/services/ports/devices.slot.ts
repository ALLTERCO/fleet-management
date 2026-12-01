// The slot behind device-connection's devices port; app wiring fills it before boot.
import {Injectable} from '@nestjs/common';

import type {FullLiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {LifetimeBatch} from '@modules/devices/public/types/devices.ingress.types';
import type {DeviceConnectionDevices} from '../../../public/ports/deviceConnection.devices.port';

type DeviceDisconnectRelease = (device: FullLiveDevice) => Promise<void>;

/** What ConnectionDevicesSlot offers its takers. */
type ConnectionDevicesSlotContract = object;

/** Holds the devices port and the disconnect hook; every call is a no-op while the port is unset. */
@Injectable()
class ConnectionDevicesSlot implements ConnectionDevicesSlotContract {
    private static devices: DeviceConnectionDevices | undefined;
    private static disconnectRelease: DeviceDisconnectRelease | undefined;

    /** Fills or empties the slot; the kept disconnect hook reaches the new fill. */
    public static set(devices: DeviceConnectionDevices | undefined): void {
        ConnectionDevicesSlot.devices = devices;
        devices?.setDisconnectRelease(ConnectionDevicesSlot.disconnectRelease);
    }

    /** The live device in memory; undefined while unset. */
    public static getDevice(shellyID: string) {
        return ConnectionDevicesSlot.devices?.getDevice(shellyID);
    }

    /** Removes the live device from memory. */
    public static deleteDevice(shellyID: string): void {
        ConnectionDevicesSlot.devices?.deleteDevice(shellyID);
    }

    /** Records the owning organization of each device. */
    public static bindDevicesToOrganization(
        externalIds: readonly string[],
        organizationId: string
    ): void {
        ConnectionDevicesSlot.devices?.bindDevicesToOrganization(
            externalIds,
            organizationId
        );
    }

    /** Tells connected clients that a component changed. */
    public static notifyComponentEvent(component: string, event: string): void {
        ConnectionDevicesSlot.devices?.notifyComponentEvent(component, event);
    }

    /** Waits for buffered device events; resolves at once while unset. */
    public static flushDeviceEvents(): Promise<void> {
        return (
            ConnectionDevicesSlot.devices?.flushDeviceEvents() ??
            Promise.resolve()
        );
    }

    /** Sets the hook for device socket disconnects. */
    public static onDeviceDisconnect(
        release: DeviceDisconnectRelease | undefined
    ): void {
        ConnectionDevicesSlot.disconnectRelease = release;
        ConnectionDevicesSlot.devices?.setDisconnectRelease(release);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static captureDeviceEvent(
        ...args: Parameters<DeviceConnectionDevices['captureDeviceEvent']>
    ): void {
        ConnectionDevicesSlot.devices?.captureDeviceEvent(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static captureChanges(
        ...args: Parameters<DeviceConnectionDevices['captureChanges']>
    ): void {
        ConnectionDevicesSlot.devices?.captureChanges(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static broadcastDeviceEventForBackend(
        ...args: Parameters<
            DeviceConnectionDevices['broadcastDeviceEventForBackend']
        >
    ): void {
        ConnectionDevicesSlot.devices?.broadcastDeviceEventForBackend(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static emitDeviceEvent(
        ...args: Parameters<DeviceConnectionDevices['emitDeviceEvent']>
    ): void {
        ConnectionDevicesSlot.devices?.emitDeviceEvent(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static emitShellyPresenceTrack(
        ...args: Parameters<DeviceConnectionDevices['emitShellyPresenceTrack']>
    ): void {
        ConnectionDevicesSlot.devices?.emitShellyPresenceTrack(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static emitBTHomeDiscoveryResult(
        ...args: Parameters<
            DeviceConnectionDevices['emitBTHomeDiscoveryResult']
        >
    ): void {
        ConnectionDevicesSlot.devices?.emitBTHomeDiscoveryResult(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static emitShellyDiscoveryDone(
        ...args: Parameters<DeviceConnectionDevices['emitShellyDiscoveryDone']>
    ): void {
        ConnectionDevicesSlot.devices?.emitShellyDiscoveryDone(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static emitShellyOtaProgress(
        ...args: Parameters<DeviceConnectionDevices['emitShellyOtaProgress']>
    ): void {
        ConnectionDevicesSlot.devices?.emitShellyOtaProgress(...args);
    }

    /** Forwards to the devices port; a no-op while unset. */
    public static emitShellyMessage(
        ...args: Parameters<DeviceConnectionDevices['emitShellyMessage']>
    ): void {
        ConnectionDevicesSlot.devices?.emitShellyMessage(...args);
    }

    /** Every live device; empty while unset. */
    public static getAllDevices(): FullLiveDevice[] {
        return ConnectionDevicesSlot.devices?.getAllDevices() ?? [];
    }

    /** The owning organization of the device; undefined while unset. */
    public static getDeviceOrg(shellyID: string): string | undefined {
        return ConnectionDevicesSlot.devices?.getDeviceOrg(shellyID);
    }

    /** Rows waiting in the lifetime buffer; 0 while unset. */
    public static lifetimeSize(): number {
        return ConnectionDevicesSlot.devices?.lifetimeSize() ?? 0;
    }

    /** Takes the lifetime buffer; fails while unset (the flusher never asks an empty buffer). */
    public static drainLifetime(): LifetimeBatch {
        return ConnectionDevicesSlot.wired().drainLifetime();
    }

    /** Puts a failed lifetime batch back; fails while unset. */
    public static prependLifetime(batch: LifetimeBatch): void {
        ConnectionDevicesSlot.wired().prependLifetime(batch);
    }

    /** Writes a lifetime batch; rejects while unset, so the flusher keeps the batch. */
    public static flushLifetimeBatch(batch: LifetimeBatch): Promise<void> {
        return ConnectionDevicesSlot.wired().flushLifetimeBatch(batch);
    }

    /** Projects a persisted status batch; resolves at once while unset. */
    public static projectPersistedStatusBatch(
        ...args: Parameters<
            DeviceConnectionDevices['projectPersistedStatusBatch']
        >
    ): Promise<void> {
        return (
            ConnectionDevicesSlot.devices?.projectPersistedStatusBatch(
                ...args
            ) ?? Promise.resolve()
        );
    }

    /** Records sensor rows; rejects while unset. */
    public static captureSensorRows(
        ...args: Parameters<DeviceConnectionDevices['captureSensorRows']>
    ) {
        return ConnectionDevicesSlot.wired().captureSensorRows(...args);
    }

    /** Appends a status batch; rejects while unset, so the caller keeps the batch. */
    public static appendStatusBatch(
        ...args: Parameters<DeviceConnectionDevices['appendStatusBatch']>
    ) {
        return ConnectionDevicesSlot.wired().appendStatusBatch(...args);
    }

    /** Appends a status batch best effort; resolves at once while unset. */
    public static appendStatusBatchBestEffort(
        ...args: Parameters<
            DeviceConnectionDevices['appendStatusBatchBestEffort']
        >
    ) {
        return (
            ConnectionDevicesSlot.devices?.appendStatusBatchBestEffort(
                ...args
            ) ?? Promise.resolve()
        );
    }

    /** Adds the device to the live collector; rejects while unset. */
    public static registerDevice(device: FullLiveDevice): boolean {
        return ConnectionDevicesSlot.wired().registerDevice(device);
    }

    /** Builds a device over HTTP; rejects while unset. */
    public static createDeviceFromHttp(
        ...args: Parameters<DeviceConnectionDevices['createDeviceFromHttp']>
    ) {
        return ConnectionDevicesSlot.wired().createDeviceFromHttp(...args);
    }

    private static wired(): DeviceConnectionDevices {
        if (!ConnectionDevicesSlot.devices) {
            throw new Error('device-connection devices port is not wired');
        }
        return ConnectionDevicesSlot.devices;
    }
}

export {ConnectionDevicesSlot as connectionDevices};

export function setDeviceConnectionDevices(
    devices: DeviceConnectionDevices | undefined
): void {
    ConnectionDevicesSlot.set(devices);
}
