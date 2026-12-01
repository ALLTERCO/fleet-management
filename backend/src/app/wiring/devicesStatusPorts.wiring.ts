// Fills devices' status and sensor function ports with the upper modules' code;
// app calls it once before boot.
// The removal caches, status energy and status virtual projection ports are
// Nest-built adapters that LegacyPortSlots hands to their slots.
import {
    setDevicesStatusFieldClassifier,
    setDevicesVirtualRoleHistory
} from '../../modules/devices/devices.module';
import {DevicesStatusFieldClassifierAdapter} from '../adapters/devicesStatusFieldClassifier.adapter';
import {DevicesVirtualRoleHistoryAdapter} from '../adapters/devicesVirtualRoleHistory.adapter';

/** Fills devices' status ports; call once, before boot. */
export function wireDevicesStatusPorts(): void {
    setDevicesVirtualRoleHistory(new DevicesVirtualRoleHistoryAdapter());
    setDevicesStatusFieldClassifier(new DevicesStatusFieldClassifierAdapter());
}
