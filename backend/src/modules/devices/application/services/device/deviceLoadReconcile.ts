// Drops devices deleted on another process from memory. The periodic reconcile
// that calls dropDeletedDevices lives in workers/devicesLoadReconcile.worker.ts.

import {listMarkedForPurge} from '../../../../../platform/database/PostgresProvider';
import * as DeviceCollector from '../DeviceCollector';
import {markDeleted, replaceDeleted} from '../ports/retiredDevices.slot';

// A device deleted on another process: hide it and drop it from memory, with
// no delete event or audit row (the deleting process wrote those).
export function forgetDeletedDevice(shellyID: string): void {
    markDeleted(shellyID);
    DeviceCollector.dropDeviceConnections([shellyID]);
}

// The safety net for a missed signal: every device waiting for purge.
export async function dropDeletedDevices(): Promise<void> {
    const asOfMs = Date.now();
    const marked = await listMarkedForPurge();
    replaceDeleted(marked, asOfMs);
    DeviceCollector.dropDeviceConnections(marked);
}
