import type {EnergySyncDeviceSnapshot} from '../types/energySyncStatusHandler.types';

export function emChannels(
    device: EnergySyncDeviceSnapshot | undefined
): number[] {
    if (!device?.status) return [];
    const channels = new Set<number>();
    for (const key of Object.keys(device.status)) {
        const match = /^(?:em1|em):(\d+)$/.exec(key);
        if (match) channels.add(Number(match[1]));
    }
    return [...channels].sort((a, b) => a - b);
}

export function rowKey(device: number, channel: number): string {
    return `${device}:${channel}`;
}

export function finiteNumber(value: unknown, fallback = 0): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

// Readers take 100.0% as finished, so outstanding work stops short; rounding hides days
const WORK_LEFT_MAX_PCT = 99.9;

export function reportedProgressPct(pct: number, workLeft: boolean): number {
    const rounded = Number(pct.toFixed(1));
    return workLeft ? Math.min(rounded, WORK_LEFT_MAX_PCT) : rounded;
}
