import {Injectable} from '@nestjs/common';

import * as DeviceCollector from '../../modules/devices/application/services/DeviceCollector';
import {DeviceEventLogger} from '../../modules/devices/application/services/DeviceEventLogger';
import * as EventDistributor from '../../modules/devices/application/services/EventDistributor';
import {flushLifetimeBatch} from '../../modules/devices/application/services/lifetimeFlush';
import {LifetimeQueueService} from '../../modules/devices/application/services/lifetimeQueue';
import ShellyDeviceFactory from '../../modules/devices/application/services/ShellyDeviceFactory';
import {
    emitBTHomeDiscoveryResult,
    emitShellyDiscoveryDone,
    emitShellyOtaProgress,
    emitShellyPresenceTrack,
    notifyComponentEvent,
    ShellyEvents
} from '../../modules/devices/application/services/ShellyEvents';
import {captureSensorRows} from '../../modules/devices/application/services/sensorCapture';
import {StatusStream} from '../../modules/devices/application/services/status/StatusStream';
import {StatusProjection} from '../../modules/devices/application/services/status/statusProjection';

import type {DeviceConnectionDevices} from '../../modules/device-connection/public/ports/deviceConnection.devices.port';
import type AbstractDevice from '../../modules/devices/application/services/AbstractDevice';
import type {LifetimeBatch} from '../../modules/devices/application/services/lifetimeQueue';

/** device-connection's devices port over the live device collector, event distributor and event log. */
@Injectable()
export class DeviceConnectionDevicesAdapter implements DeviceConnectionDevices {
    public constructor(
        private readonly deviceEventLogger: DeviceEventLogger,
        private readonly lifetimeQueueService: LifetimeQueueService,
        private readonly shellyEvents: ShellyEvents,
        private readonly statusStream: StatusStream,
        private readonly statusProjection: StatusProjection
    ) {}

    public getDevice(shellyID: string) {
        return DeviceCollector.getDevice(shellyID);
    }

    public deleteDevice(shellyID: string) {
        return DeviceCollector.deleteDevice(shellyID);
    }

    public bindDevicesToOrganization(
        externalIds: readonly string[],
        organizationId: string
    ): void {
        EventDistributor.bindDevicesToOrganization(externalIds, organizationId);
    }

    public notifyComponentEvent(component: string, event: string): void {
        notifyComponentEvent(component, event);
    }

    public flushDeviceEvents(): Promise<void> {
        return this.deviceEventLogger.flush();
    }

    public setDisconnectRelease(
        release: ((device: AbstractDevice) => Promise<void>) | undefined
    ): void {
        this.shellyEvents.connectDisconnectRelease(release);
    }

    public getAllDevices() {
        return DeviceCollector.getAll();
    }

    public getDeviceOrg(shellyID: string) {
        return EventDistributor.getDeviceOrg(shellyID);
    }

    public captureDeviceEvent(
        ...args: Parameters<DeviceEventLogger['captureDeviceEvent']>
    ): void {
        this.deviceEventLogger.captureDeviceEvent(...args);
    }

    public captureChanges(
        ...args: Parameters<DeviceEventLogger['captureChanges']>
    ): void {
        this.deviceEventLogger.captureChanges(...args);
    }

    public broadcastDeviceEventForBackend(
        ...args: Parameters<ShellyEvents['broadcastDeviceEventForBackend']>
    ): void {
        this.shellyEvents.broadcastDeviceEventForBackend(...args);
    }

    public emitDeviceEvent(
        ...args: Parameters<ShellyEvents['emitDeviceEvent']>
    ): void {
        this.shellyEvents.emitDeviceEvent(...args);
    }

    public emitShellyPresenceTrack(
        ...args: Parameters<typeof emitShellyPresenceTrack>
    ): void {
        emitShellyPresenceTrack(...args);
    }

    public emitBTHomeDiscoveryResult(
        ...args: Parameters<typeof emitBTHomeDiscoveryResult>
    ): void {
        emitBTHomeDiscoveryResult(...args);
    }

    public emitShellyDiscoveryDone(
        ...args: Parameters<typeof emitShellyDiscoveryDone>
    ): void {
        emitShellyDiscoveryDone(...args);
    }

    public emitShellyOtaProgress(
        ...args: Parameters<typeof emitShellyOtaProgress>
    ): void {
        emitShellyOtaProgress(...args);
    }

    public emitShellyMessage(
        ...args: Parameters<ShellyEvents['emitShellyMessage']>
    ): void {
        this.shellyEvents.emitShellyMessage(...args);
    }

    public lifetimeSize(): number {
        return this.lifetimeQueueService.lifetimeQueue.size();
    }

    public drainLifetime(): LifetimeBatch {
        return this.lifetimeQueueService.lifetimeQueue.drain();
    }

    public prependLifetime(batch: LifetimeBatch): void {
        this.lifetimeQueueService.lifetimeQueue.prepend(batch);
    }

    public flushLifetimeBatch(batch: LifetimeBatch): Promise<void> {
        return flushLifetimeBatch(batch);
    }

    public projectPersistedStatusBatch(
        ...args: Parameters<StatusProjection['projectPersistedStatusBatch']>
    ): Promise<void> {
        return this.statusProjection.projectPersistedStatusBatch(...args);
    }

    public captureSensorRows(...args: Parameters<typeof captureSensorRows>) {
        return captureSensorRows(...args);
    }

    public appendStatusBatch(
        ...args: Parameters<StatusStream['appendStatusBatch']>
    ) {
        return this.statusStream.appendStatusBatch(...args);
    }

    public appendStatusBatchBestEffort(
        ...args: Parameters<StatusStream['appendStatusBatchBestEffort']>
    ) {
        return this.statusStream.appendStatusBatchBestEffort(...args);
    }

    public registerDevice(device: AbstractDevice): boolean {
        return DeviceCollector.register(device);
    }

    public createDeviceFromHttp(
        ...args: Parameters<typeof ShellyDeviceFactory.fromHttp>
    ) {
        return ShellyDeviceFactory.fromHttp(...args);
    }
}
