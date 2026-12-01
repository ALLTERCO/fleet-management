// The slot behind devices' device lifecycle port; app wiring fills it before boot.
import type {DevicesDeviceLifecycle} from '../../../public/ports/devices.deviceLifecycle.port';
import type {
    DevicesClosedAlertRow,
    DevicesDeletedDeviceAlertsInput
} from '../../../public/types/devices.deviceLifecycle.types';

// One slot, filled by app wiring before boot.
const slot: {lifecycle?: DevicesDeviceLifecycle} = {};

export function setDevicesDeviceLifecycle(
    lifecycle: DevicesDeviceLifecycle | undefined
): void {
    slot.lifecycle = lifecycle;
}

function notWired(): Error {
    return new Error('Devices device lifecycle port is not wired');
}

export function excludeRetired<T extends {shellyID: string}>(
    devices: readonly T[]
): T[] {
    if (!slot.lifecycle) throw notWired();
    return slot.lifecycle.excludeRetired(devices);
}

export function isDeleted(externalId: string): boolean {
    if (!slot.lifecycle) throw notWired();
    return slot.lifecycle.isDeleted(externalId);
}

export function markDeleted(externalId: string): void {
    if (!slot.lifecycle) throw notWired();
    slot.lifecycle.markDeleted(externalId);
}

export function markRetired(externalId: string): void {
    if (!slot.lifecycle) throw notWired();
    slot.lifecycle.markRetired(externalId);
}

export function markRestored(externalId: string): void {
    if (!slot.lifecycle) throw notWired();
    slot.lifecycle.markRestored(externalId);
}

export function denyDevice(id: number, username?: string): Promise<boolean> {
    if (!slot.lifecycle) return Promise.reject(notWired());
    return slot.lifecycle.denyDevice(id, username);
}

export function resolveOpenAlertsForDeletedDevice(
    input: DevicesDeletedDeviceAlertsInput
): Promise<DevicesClosedAlertRow[]> {
    if (!slot.lifecycle) return Promise.reject(notWired());
    return slot.lifecycle.resolveOpenAlertsForDeletedDevice(input);
}

export function emitResolvedAlerts(
    rows: readonly DevicesClosedAlertRow[]
): void {
    if (!slot.lifecycle) throw notWired();
    slot.lifecycle.emitResolvedAlerts(rows);
}
