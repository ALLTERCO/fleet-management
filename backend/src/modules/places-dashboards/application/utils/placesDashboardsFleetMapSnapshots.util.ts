import {type FleetMapAlertPin} from '@contracts/fleetMap';

import type {AlertSeverity} from '@contracts/alert';
import type {LiveDevice} from '@modules/devices/public/types/devices.device.types';
import type {
    CacheEntry,
    OpenAlertBucket,
    Snapshot
} from '../types/placesDashboardsFleetMapSnapshots.types';

const CACHE_TTL_MS = 5_000;

const RSSI_GOOD_DBM = -55;

const RSSI_FLOOR_DBM = -90;

export function readCache<T extends Snapshot>(
    cache: Map<string, CacheEntry<T>>,
    orgId: string
): T | null {
    const e = cache.get(orgId);
    return e && e.expiresAt > Date.now() ? e.value : null;
}

export function writeCache<T extends Snapshot>(
    cache: Map<string, CacheEntry<T>>,
    orgId: string,
    value: T
): T {
    cache.set(orgId, {value, expiresAt: Date.now() + CACHE_TTL_MS});
    return value;
}

export function nowIso(): string {
    return new Date().toISOString();
}

export function avgSignalHealth(devices: readonly LiveDevice[]): number {
    let sum = 0;
    let n = 0;
    for (const dev of devices) {
        if (!dev.online) continue;
        const status = (dev.status ?? {}) as Record<string, unknown>;
        const wifi = status.wifi as {rssi?: number} | undefined;
        if (!wifi || typeof wifi.rssi !== 'number') continue;
        sum += rssiToHealth(wifi.rssi);
        n += 1;
    }
    return n === 0 ? 0 : sum / n;
}

function rssiToHealth(rssi: number): number {
    if (rssi >= RSSI_GOOD_DBM) return 100;
    if (rssi <= RSSI_FLOOR_DBM) return 0;
    return ((rssi - RSSI_FLOOR_DBM) / (RSSI_GOOD_DBM - RSSI_FLOOR_DBM)) * 100;
}

export const SEVERITY_RANK: Record<AlertSeverity, number> = {
    critical: 3,
    warning: 2,
    info: 1
};

export function rollUpLocationAlerts(
    locationId: number,
    shellyIDs: readonly string[],
    openByDevice: ReadonlyMap<string, OpenAlertBucket>
): FleetMapAlertPin {
    let count = 0;
    let top: AlertSeverity | null = null;
    let oldest: string | null = null;
    for (const sid of shellyIDs) {
        const b = openByDevice.get(sid);
        if (!b) continue;
        count += b.count;
        if (b.top && (!top || SEVERITY_RANK[b.top] > SEVERITY_RANK[top])) {
            top = b.top;
        }
        if (b.oldest && (!oldest || b.oldest < oldest)) {
            oldest = b.oldest;
        }
    }
    return {
        locationId,
        openAlertCount: count,
        topSeverity: top,
        oldestActiveSince: oldest
    };
}

export function isSeverity(v: string | undefined): v is AlertSeverity {
    return v === 'critical' || v === 'warning' || v === 'info';
}
