import {getLevel, type ObsLevel} from '../level';
import {observabilitySamplers} from './ports/samplers.slot';

import type {IntervalHistogram} from 'node:perf_hooks';
import type {HistoryEntry} from '../utils/history';
import type {GcStats} from './observabilityGcStats.service';
import type {
    InitDurationEntry,
    InitDurationStats
} from './observabilityInitDurations.service';

export type {GcStats, InitDurationEntry, InitDurationStats};
export {getLevel};

export function getLagMs(): number {
    return observabilitySamplers().getLagMs();
}

export function getWsClientCount(): number {
    return observabilitySamplers().getWsClientCount();
}

export function setWsClientCount(count: number): void {
    observabilitySamplers().setWsClientCount(count);
}

export function isDbWritesDisabled(): boolean {
    return observabilitySamplers().isDbWritesDisabled();
}

export function setDbWritesDisabled(v: boolean): void {
    observabilitySamplers().setDbWritesDisabled(v);
}

export function getHeapTrend(): 'growing' | 'stable' | 'shrinking' {
    return observabilitySamplers().getHeapTrend();
}

export function getCpuUserPct(): number {
    return observabilitySamplers().getCpuUserPct();
}

export function getCpuSystemPct(): number {
    return observabilitySamplers().getCpuSystemPct();
}

export function getEventLoopHistogram(): IntervalHistogram | undefined {
    return observabilitySamplers().getEventLoopHistogram();
}

export function getGcStats(): GcStats {
    return observabilitySamplers().getGcStats();
}

export function recordInitDuration(shellyID: string, durationMs: number): void {
    observabilitySamplers().recordInitDuration(shellyID, durationMs);
}

export function getInitDurations(): InitDurationEntry[] {
    return observabilitySamplers().getInitDurations();
}

export function resetInitDurations(): void {
    observabilitySamplers().resetInitDurations();
}

export function getInitDurationStats(): InitDurationStats | null {
    return observabilitySamplers().getInitDurationStats();
}

export function getMetricHistory(): HistoryEntry[] {
    return observabilitySamplers().getMetricHistory();
}

export function getCoarseMetricHistory(): HistoryEntry[] {
    return observabilitySamplers().getCoarseMetricHistory();
}

export function setSnapshotProducer(produce: () => unknown | null): void {
    observabilitySamplers().setSnapshotProducer(produce);
}

export function getDiskUsage(): Record<string, number> {
    return observabilitySamplers().getDiskUsage();
}

export function setLevel(l: ObsLevel): void {
    observabilitySamplers().setLevel(l);
}

export function shutdownSamplers(): void {
    observabilitySamplers().shutdownSamplers();
}
