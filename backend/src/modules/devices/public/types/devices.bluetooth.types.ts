// Public types of the devices module for the Bluetooth components: the gateway
// device a BTHome call talks to and the device list row.

import type AbstractDevice from '../../application/services/AbstractDevice';
import type {BluAssistConnection as BluAssistConnectionRow} from '../../application/services/bluAssistConnectionTracker';
import type ShellyDevice from '../../application/services/ShellyDevice';

/** The gateway device with the BTHome calls the BTHome component uses. */
export type BluetoothGatewayDevice = Pick<
    ShellyDevice,
    | 'sendRPC'
    | 'config'
    | 'status'
    | 'listBTHomeDiscoveries'
    | 'getBTHomeObjectInfos'
    | 'startBTHomeControlLearning'
    | 'stopBTHomeControlLearning'
    | 'getBTHomeLearningState'
    | 'getBTHomeControls'
    | 'addBTHomeSensor'
    | 'removeBTHomeSensor'
    | 'addBTHomeDeviceManual'
    | 'removeBTHomeDevice'
    | 'pairBTHomeDeviceFully'
>;

/** One connected device in the list: id, info, status and config. */
export type BluetoothListedDevice = Pick<
    AbstractDevice,
    'shellyID' | 'info' | 'status' | 'config'
>;

/** One BLU assistant connection a device holds (the tracker's row). */
export type BluAssistConnection = BluAssistConnectionRow;
