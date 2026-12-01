// devices' small reads and helpers for the modules that call them from class code (TARGET 6.4): every method
// forwards to today's internal function; nothing is kept here and nothing runs at construction.

import {Injectable} from '@nestjs/common';

import * as DeviceKindRepository from '../../adapters/repositories/device/deviceKindRepository';
import * as ImageOverrideRepository from '../../adapters/repositories/device/imageOverrideRepository';
import * as KindRepository from '../../adapters/repositories/kindRepository';
import * as BTHomeData from '../../application/services/BTHomeData';
import * as BluAssistConnectionTracker from '../../application/services/bluAssistConnectionTracker';
import * as DeviceCollector from '../../application/services/DeviceCollector';
import * as DeviceMembershipCache from '../../application/services/device/deviceMembershipCache';
import * as QueryDeviceEvents from '../../application/services/deviceEvents/queryDeviceEvents';
import * as DeviceKindValidator from '../../application/services/deviceKindValidator';
import * as ShellyEvents from '../../application/services/ShellyEvents';
import * as ScopeResolver from '../../application/services/scopeResolver';
import * as SensorCapture from '../../application/services/sensorCapture';
import * as StatusBatchReceipt from '../../application/services/status/statusBatchReceipt';
import * as ComponentKey from '../../application/utils/componentKey';
import * as DeviceCapabilities from '../../application/utils/deviceCapabilities';
import * as KnownShellyModels from '../../application/utils/knownShellyModels';
import * as ShellyDataTypes from '../../application/utils/shelly.dataTypes';

/** Device reads and helpers that class callers in other modules use. */
@Injectable()
export class DevicesReadsFacade {
    /** Forwards to ComponentKey.parseComponentKey. */
    public parseComponentKey(
        ...args: Parameters<typeof ComponentKey.parseComponentKey>
    ) {
        return ComponentKey.parseComponentKey(...args);
    }

    /** Forwards to DeviceCapabilities.isWallDisplayInfo. */
    public isWallDisplayInfo(
        ...args: Parameters<typeof DeviceCapabilities.isWallDisplayInfo>
    ) {
        return DeviceCapabilities.isWallDisplayInfo(...args);
    }

    /** Forwards to ShellyDataTypes.statusFieldGroup. */
    public statusFieldGroup(
        ...args: Parameters<typeof ShellyDataTypes.statusFieldGroup>
    ) {
        return ShellyDataTypes.statusFieldGroup(...args);
    }

    /** Forwards to KnownShellyModels.isKnownShellyModel. */
    public isKnownShellyModel(
        ...args: Parameters<typeof KnownShellyModels.isKnownShellyModel>
    ) {
        return KnownShellyModels.isKnownShellyModel(...args);
    }

    /** Forwards to SensorCapture.classifyNativeNumeric. */
    public classifyNativeNumeric(
        ...args: Parameters<typeof SensorCapture.classifyNativeNumeric>
    ) {
        return SensorCapture.classifyNativeNumeric(...args);
    }

    /** Forwards to StatusBatchReceipt.pushStatusBatches. */
    public pushStatusBatches(
        ...args: Parameters<typeof StatusBatchReceipt.pushStatusBatches>
    ) {
        return StatusBatchReceipt.pushStatusBatches(...args);
    }

    /** Forwards to StatusBatchReceipt.sliceStatusBatch. */
    public sliceStatusBatch(
        ...args: Parameters<typeof StatusBatchReceipt.sliceStatusBatch>
    ) {
        return StatusBatchReceipt.sliceStatusBatch(...args);
    }

    /** Forwards to StatusBatchReceipt.storedStatusRows. */
    public storedStatusRows(
        ...args: Parameters<typeof StatusBatchReceipt.storedStatusRows>
    ) {
        return StatusBatchReceipt.storedStatusRows(...args);
    }

    /** Forwards to ShellyEvents.emitWaitingRoomAcceptedBatch. */
    public emitWaitingRoomAcceptedBatch(
        ...args: Parameters<typeof ShellyEvents.emitWaitingRoomAcceptedBatch>
    ) {
        return ShellyEvents.emitWaitingRoomAcceptedBatch(...args);
    }

    /** Forwards to ShellyEvents.emitWaitingRoomDenied. */
    public emitWaitingRoomDenied(
        ...args: Parameters<typeof ShellyEvents.emitWaitingRoomDenied>
    ) {
        return ShellyEvents.emitWaitingRoomDenied(...args);
    }

    /** Forwards to DeviceCollector.dropDeviceConnections. */
    public dropDeviceConnections(
        ...args: Parameters<typeof DeviceCollector.dropDeviceConnections>
    ) {
        return DeviceCollector.dropDeviceConnections(...args);
    }

    /** Forwards to DeviceCollector.getDevice. */
    public getDevice(...args: Parameters<typeof DeviceCollector.getDevice>) {
        return DeviceCollector.getDevice(...args);
    }

    /** Forwards to DeviceKindValidator.assertDeviceKindAllowed. */
    public assertDeviceKindAllowed(
        ...args: Parameters<typeof DeviceKindValidator.assertDeviceKindAllowed>
    ) {
        return DeviceKindValidator.assertDeviceKindAllowed(...args);
    }

    /** Forwards to QueryDeviceEvents.queryDeviceEvents. */
    public queryDeviceEvents(
        ...args: Parameters<typeof QueryDeviceEvents.queryDeviceEvents>
    ) {
        return QueryDeviceEvents.queryDeviceEvents(...args);
    }

    /** Forwards to QueryDeviceEvents.listOperationCounterCatalog. */
    public listOperationCounterCatalog(
        ...args: Parameters<
            typeof QueryDeviceEvents.listOperationCounterCatalog
        >
    ) {
        return QueryDeviceEvents.listOperationCounterCatalog(...args);
    }

    /** Forwards to DeviceMembershipCache.readDeviceMemberships. */
    public readDeviceMemberships(
        ...args: Parameters<typeof DeviceMembershipCache.readDeviceMemberships>
    ) {
        return DeviceMembershipCache.readDeviceMemberships(...args);
    }

    /** Forwards to KindRepository.loadKind. */
    public loadKind(...args: Parameters<typeof KindRepository.loadKind>) {
        return KindRepository.loadKind(...args);
    }

    /** Forwards to BTHomeData.isBluTransportStale. */
    public isBluTransportStale(
        ...args: Parameters<typeof BTHomeData.isBluTransportStale>
    ) {
        return BTHomeData.isBluTransportStale(...args);
    }

    /** Forwards to BTHomeData.bluSilenceThresholdMs. */
    public bluSilenceThresholdMs(
        ...args: Parameters<typeof BTHomeData.bluSilenceThresholdMs>
    ) {
        return BTHomeData.bluSilenceThresholdMs(...args);
    }

    /** Forwards to BTHomeData.resolveBluPresentationImageModel. */
    public resolveBluPresentationImageModel(
        ...args: Parameters<typeof BTHomeData.resolveBluPresentationImageModel>
    ) {
        return BTHomeData.resolveBluPresentationImageModel(...args);
    }

    /** Whether the model id is a known BLU device model. */
    public isKnownBluModel(modelId: string): boolean {
        return Boolean(BTHomeData.BLU_DEVICES[modelId]);
    }

    /** The BTHome object info for an object id, when known. */
    public bthomeObjectInfo(objId: number) {
        return BTHomeData.bthomeObjectInfos[objId];
    }

    /** Forwards to DeviceKindRepository.getDeviceCostCenter. */
    public getDeviceCostCenter(
        ...args: Parameters<typeof DeviceKindRepository.getDeviceCostCenter>
    ) {
        return DeviceKindRepository.getDeviceCostCenter(...args);
    }

    /** Forwards to DeviceKindRepository.listDeviceKinds. */
    public listDeviceKinds(
        ...args: Parameters<typeof DeviceKindRepository.listDeviceKinds>
    ) {
        return DeviceKindRepository.listDeviceKinds(...args);
    }

    /** Forwards to ImageOverrideRepository.getDeviceDecoration. */
    public getDeviceDecoration(
        ...args: Parameters<typeof ImageOverrideRepository.getDeviceDecoration>
    ) {
        return ImageOverrideRepository.getDeviceDecoration(...args);
    }

    /** Forwards to ScopeResolver.resolveScopeShellyIDs. */
    public resolveScopeShellyIDs(
        ...args: Parameters<typeof ScopeResolver.resolveScopeShellyIDs>
    ) {
        return ScopeResolver.resolveScopeShellyIDs(...args);
    }

    /** Forwards to BluAssistConnectionTracker.listConnections. */
    public listBluAssistConnections(
        ...args: Parameters<typeof BluAssistConnectionTracker.listConnections>
    ) {
        return BluAssistConnectionTracker.listConnections(...args);
    }
}
