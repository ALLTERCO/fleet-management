// Bridges numeric deviceId rows to shellyID ACLs so cross-org reads cannot leak

import {getAll} from '../../../../devices/application/services/DeviceCollector';
import {accessibleShellyIds} from '../../utils/energyDeviceAccessFilter.util';

import type {DeviceAccessSender} from '../../types/energyDeviceAccessFilter.types';

// Keeps rows whose shellyID the sender can access; cross-org providers keep all
export async function filterRowsByDeviceAccess<T extends {deviceId: number}>(
    rows: ReadonlyArray<T>,
    sender: DeviceAccessSender
): Promise<T[]> {
    if (sender.canCrossOrganizations?.() ?? false) return rows.slice();
    const idMap = mapDeviceIdsToShellyIds(rows);
    const allowed = await accessibleShellyIds([...idMap.values()], sender);
    return rows.filter((row) => {
        const shellyId = idMap.get(row.deviceId);
        return shellyId !== undefined && allowed.has(shellyId);
    });
}

// Used by write paths to reject before mutating PG
export async function senderCanAccessDevice(
    deviceId: number,
    sender: DeviceAccessSender
): Promise<boolean> {
    if (sender.canCrossOrganizations?.() ?? false) return true;
    const shellyId = lookupShellyId(deviceId);
    if (!shellyId) return false;
    const allowed = await sender.filterAccessibleDevices([shellyId]);
    return allowed.has(shellyId);
}

function mapDeviceIdsToShellyIds<T extends {deviceId: number}>(
    rows: ReadonlyArray<T>
): Map<number, string> {
    const needed = new Set(rows.map((r) => r.deviceId));
    const out = new Map<number, string>();
    for (const device of getAll()) {
        if (needed.has(device.id)) out.set(device.id, device.shellyID);
    }
    return out;
}

export function lookupShellyId(deviceId: number): string | null {
    for (const device of getAll()) {
        if (device.id === deviceId) return device.shellyID;
    }
    return null;
}
