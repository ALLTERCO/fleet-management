// Fills devices' push batch port with energy's code; app calls it once before
// boot. The access watch and device fence ports are Nest-built adapters that
// LegacyPortSlots hands to their slots.
import {setDevicesPushBatch} from '../../modules/devices/devices.module';
import {DevicesConnectionPushBatchAdapter} from '../adapters/devicesConnectionPushBatch.adapter';

/** Fills devices' ports; call once, before boot. */
export function wireDevicesConnectionPorts(): void {
    setDevicesPushBatch(new DevicesConnectionPushBatchAdapter());
}
