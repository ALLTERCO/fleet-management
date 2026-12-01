import type {DeviceAtLocation} from '../types/placesDashboardsLocationHeatmap.types';

// Heatmap points from live device signal and location geo; pure, no DB imports

interface HeatmapPoint {
    lat: number;
    lng: number;
    weight: number;
}

/** RSSI to 0..1 weight: -100 dBm and below is 0, -30 dBm and above is 1, linear between */
export function normaliseRssi(rssi: number): number {
    if (!Number.isFinite(rssi)) return 0;
    const clamped = Math.max(-100, Math.min(-30, rssi));
    return (clamped + 100) / 70;
}

/** Devices with missing RSSI or non-finite coords are dropped */
export function buildSignalHeatmap(
    devices: readonly DeviceAtLocation[]
): HeatmapPoint[] {
    const out: HeatmapPoint[] = [];
    for (const d of devices) {
        if (typeof d.rssi !== 'number' || !Number.isFinite(d.rssi)) continue;
        if (!Number.isFinite(d.lat) || !Number.isFinite(d.lng)) continue;
        out.push({lat: d.lat, lng: d.lng, weight: normaliseRssi(d.rssi)});
    }
    return out;
}
