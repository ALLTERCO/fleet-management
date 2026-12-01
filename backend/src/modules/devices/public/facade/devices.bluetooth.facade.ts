// devices' Bluetooth helpers for the BTHome and BluAssist components (TARGET 6.1):
// every method forwards to today's internal function; nothing is kept here.

import {Injectable} from '@nestjs/common';

import RpcError from '../../../../platform/rpc/types/RpcError';
import * as BTHomeData from '../../application/services/BTHomeData';
import * as BluAssistConnectionTracker from '../../application/services/bluAssistConnectionTracker';
import * as DeviceCollector from '../../application/services/DeviceCollector';

import type ShellyDevice from '../../application/services/ShellyDevice';
import type {
    BluetoothGatewayDevice,
    BluetoothListedDevice
} from '../types/devices.bluetooth.types';

/** What the Bluetooth components take from devices. */
@Injectable()
export class DevicesBluetoothFacade {
    /** The most BluAssist connections one gateway keeps. */
    public readonly maxBluAssistConnections =
        BluAssistConnectionTracker.MAX_PER_DEVICE;

    /** The gateway device; throws DeviceNotFound when it is unknown. */
    public getGatewayOrThrow(shellyID: string): BluetoothGatewayDevice {
        const device = DeviceCollector.getDevice(shellyID) as ShellyDevice;
        if (!device) throw RpcError.DeviceNotFound();
        return device;
    }

    /** Every connected device. */
    public listDevices(): BluetoothListedDevice[] {
        return DeviceCollector.getAll();
    }

    public recordBluAssistConnect(
        ...args: Parameters<typeof BluAssistConnectionTracker.recordConnect>
    ): ReturnType<typeof BluAssistConnectionTracker.recordConnect> {
        return BluAssistConnectionTracker.recordConnect(...args);
    }

    public recordBluAssistDisconnect(
        ...args: Parameters<typeof BluAssistConnectionTracker.recordDisconnect>
    ): ReturnType<typeof BluAssistConnectionTracker.recordDisconnect> {
        return BluAssistConnectionTracker.recordDisconnect(...args);
    }

    public markBluAssistDiscovered(
        ...args: Parameters<typeof BluAssistConnectionTracker.markDiscovered>
    ): ReturnType<typeof BluAssistConnectionTracker.markDiscovered> {
        return BluAssistConnectionTracker.markDiscovered(...args);
    }

    public listBluAssistConnections(
        ...args: Parameters<typeof BluAssistConnectionTracker.listConnections>
    ): ReturnType<typeof BluAssistConnectionTracker.listConnections> {
        return BluAssistConnectionTracker.listConnections(...args);
    }

    public resolveBluDeviceInfo(
        ...args: Parameters<typeof BTHomeData.resolveBluDeviceInfo>
    ): ReturnType<typeof BTHomeData.resolveBluDeviceInfo> {
        return BTHomeData.resolveBluDeviceInfo(...args);
    }

    public mapBTHomeKnownObjects(
        ...args: Parameters<typeof BTHomeData.mapBTHomeKnownObjects>
    ): ReturnType<typeof BTHomeData.mapBTHomeKnownObjects> {
        return BTHomeData.mapBTHomeKnownObjects(...args);
    }

    public mapBTHomeKnownSensorObjects(
        ...args: Parameters<typeof BTHomeData.mapBTHomeKnownSensorObjects>
    ): ReturnType<typeof BTHomeData.mapBTHomeKnownSensorObjects> {
        return BTHomeData.mapBTHomeKnownSensorObjects(...args);
    }
}
