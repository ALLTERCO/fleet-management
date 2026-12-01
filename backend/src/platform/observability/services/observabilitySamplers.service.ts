import {type IntervalHistogram, monitorEventLoopDelay} from 'node:perf_hooks';

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {safeInterval} from '../../shared/services/faultGuard';
import {getLogger} from '../../shared/services/logging/logger';
import {getLevel, type ObsLevel, storeLevel} from '../level';
import {type HistoryEntry, mergeEntries} from '../utils/history';
import {pushRing} from '../utils/util/ringBuffer';
import {resetBrowserResources} from './browserResources';
import {startEventLoopWindow, stopEventLoopWindow} from './eventLoopWindow';
import {ObservabilityDiskUsage} from './observabilityDiskUsage.service';
import {
    type GcStats,
    ObservabilityGcStats
} from './observabilityGcStats.service';
import {
    type InitDurationEntry,
    type InitDurationStats,
    ObservabilityInitDurations
} from './observabilityInitDurations.service';
import {liveGauge} from './processMetrics';

/** What ObservabilitySamplers offers its takers. */
export interface ObservabilitySamplersContract
    extends Pick<
        ObservabilitySamplers,
        | 'getLagMs'
        | 'getWsClientCount'
        | 'setWsClientCount'
        | 'isDbWritesDisabled'
        | 'setDbWritesDisabled'
        | 'getHeapTrend'
        | 'getCpuUserPct'
        | 'getCpuSystemPct'
        | 'getEventLoopHistogram'
        | 'getGcStats'
        | 'recordInitDuration'
        | 'getInitDurations'
        | 'resetInitDurations'
        | 'getInitDurationStats'
        | 'getMetricHistory'
        | 'getCoarseMetricHistory'
        | 'setSnapshotProducer'
        | 'getDiskUsage'
        | 'setLevel'
        | 'shutdownSamplers'
    > {}

@Injectable()
export class ObservabilitySamplers implements ObservabilitySamplersContract {
    private readonly logger = getLogger('Observability');
    private lagMs = 0;
    private wsClientCount = 0;
    private dbWritesDisabled = false;
    private lagInterval: ReturnType<typeof setInterval> | undefined;
    private prevHeapUsed = 0;
    private heapTrend: 'growing' | 'stable' | 'shrinking' = 'stable';
    private prevCpuUsage = process.cpuUsage();
    private prevCpuTime = Date.now();
    private cpuUserPct = 0;
    private cpuSystemPct = 0;
    private elHistogram: IntervalHistogram | undefined;
    private readonly metricHistory: HistoryEntry[] = [];
    // 24 h at one point per minute: each point is the peak of 12 fine snapshots.
    private readonly COARSE_EVERY = 12;
    private readonly COARSE_SIZE = 1440;
    private readonly coarseHistory: HistoryEntry[] = [];
    private snapshotsSinceCoarse = 0;
    private snapshotInterval: ReturnType<typeof setInterval> | undefined;
    // Registered indirection breaks the samplers→exporter import cycle.
    private snapshotProducer: () => unknown | null = () => null;

    constructor(
        private readonly diskUsage: ObservabilityDiskUsage,
        private readonly initDurations: ObservabilityInitDurations,
        private readonly gc: ObservabilityGcStats
    ) {
        liveGauge(
            'fm_ws_clients',
            'Connected WebSocket clients',
            () => this.wsClientCount
        );
        liveGauge(
            'fm_obs_level',
            'Current observability level (0-3)',
            getLevel
        );
        liveGauge(
            'fm_db_writes_disabled',
            'Whether hot-path DB writes are disabled (diagnostic mode)',
            () => (this.dbWritesDisabled ? 1 : 0)
        );
        liveGauge(
            'fm_redis_disabled',
            'Whether Redis adapter is the null impl (FM_REDIS_DISABLED at boot)',
            () => (tuning.redis.disabled ? 1 : 0)
        );
    }

    getLagMs(): number {
        return this.lagMs;
    }

    getWsClientCount(): number {
        return this.wsClientCount;
    }

    setWsClientCount(count: number): void {
        this.wsClientCount = count;
    }

    isDbWritesDisabled(): boolean {
        return this.dbWritesDisabled;
    }

    setDbWritesDisabled(v: boolean): void {
        this.dbWritesDisabled = v;
        this.logger.warn(
            'DB writes %s',
            v ? 'DISABLED (diagnostic mode)' : 'RE-ENABLED'
        );
    }

    getHeapTrend(): 'growing' | 'stable' | 'shrinking' {
        return this.heapTrend;
    }

    getCpuUserPct(): number {
        return this.cpuUserPct;
    }

    getCpuSystemPct(): number {
        return this.cpuSystemPct;
    }

    getEventLoopHistogram(): IntervalHistogram | undefined {
        return this.elHistogram;
    }

    getGcStats(): GcStats {
        return this.gc.stats();
    }

    recordInitDuration(shellyID: string, durationMs: number): void {
        this.initDurations.record(shellyID, durationMs);
    }

    getInitDurations(): InitDurationEntry[] {
        return this.initDurations.list();
    }

    resetInitDurations(): void {
        this.initDurations.reset();
    }

    getInitDurationStats(): InitDurationStats | null {
        return this.initDurations.stats();
    }

    getMetricHistory(): HistoryEntry[] {
        return this.metricHistory;
    }

    getCoarseMetricHistory(): HistoryEntry[] {
        return this.coarseHistory;
    }

    setSnapshotProducer(produce: () => unknown | null): void {
        this.snapshotProducer = produce;
    }

    getDiskUsage(): Record<string, number> {
        return this.diskUsage.getDiskUsage();
    }

    private startLagMeasurement(): void {
        let lastHr = process.hrtime.bigint();
        let tick = 0;
        this.lagInterval = safeInterval('obs-lag', 1000, () => {
            const now = process.hrtime.bigint();
            const elapsed = Number(now - lastHr) / 1e6;
            this.lagMs = Math.max(0, elapsed - 1000);
            lastHr = now;

            tick++;
            if (tick >= 30) {
                tick = 0;
                this.sampleHeapTrend();
                this.sampleCpuDelta();
            }
        });
        this.lagInterval.unref();

        this.elHistogram = monitorEventLoopDelay({resolution: 20});
        this.elHistogram.enable();
        startEventLoopWindow({withDelay: tuning.observability.dbTimingDetail});

        this.gc.start();
    }

    private sampleHeapTrend(): void {
        const currentHeap = process.memoryUsage().heapUsed;
        if (this.prevHeapUsed > 0) {
            const diff = currentHeap - this.prevHeapUsed;
            const threshold = this.prevHeapUsed * 0.05;
            if (diff > threshold) this.heapTrend = 'growing';
            else if (diff < -threshold) this.heapTrend = 'shrinking';
            else this.heapTrend = 'stable';
        }
        this.prevHeapUsed = currentHeap;
    }

    private sampleCpuDelta(): void {
        const nowCpu = process.cpuUsage(this.prevCpuUsage);
        const nowTime = Date.now();
        const elapsedMs = nowTime - this.prevCpuTime;
        if (elapsedMs > 0) {
            this.cpuUserPct = Math.round(
                (nowCpu.user / 1000 / elapsedMs) * 100
            );
            this.cpuSystemPct = Math.round(
                (nowCpu.system / 1000 / elapsedMs) * 100
            );
        }
        this.prevCpuUsage = process.cpuUsage();
        this.prevCpuTime = nowTime;
    }

    private stopLagMeasurement(): void {
        if (this.lagInterval) {
            clearInterval(this.lagInterval);
            this.lagInterval = undefined;
        }
        this.lagMs = 0;
        if (this.elHistogram) {
            this.elHistogram.disable();
            this.elHistogram = undefined;
        }
        stopEventLoopWindow();
        this.gc.stop();
    }

    private startSnapshotInterval(): void {
        this.snapshotInterval = safeInterval('obs-snapshot', 5000, () => {
            const m = this.snapshotProducer();
            if (!m) return;
            pushRing(
                this.metricHistory,
                {ts: Date.now(), metrics: m},
                tuning.observability.historyRingSize
            );
            if (++this.snapshotsSinceCoarse < this.COARSE_EVERY) return;
            this.snapshotsSinceCoarse = 0;
            pushRing(
                this.coarseHistory,
                mergeEntries(this.metricHistory.slice(-this.COARSE_EVERY)),
                this.COARSE_SIZE
            );
        });
        this.snapshotInterval.unref();
    }

    private stopSnapshotInterval(): void {
        if (this.snapshotInterval) {
            clearInterval(this.snapshotInterval);
            this.snapshotInterval = undefined;
        }
        this.metricHistory.length = 0;
        this.coarseHistory.length = 0;
        this.snapshotsSinceCoarse = 0;
    }

    setLevel(l: ObsLevel): void {
        const prev = getLevel();
        storeLevel(l);
        if (l < 2) resetBrowserResources();
        if (l > 0 && !this.lagInterval) this.startLagMeasurement();
        if (l === 0 && this.lagInterval) this.stopLagMeasurement();
        if (l > 0 && !this.snapshotInterval) this.startSnapshotInterval();
        if (l === 0 && this.snapshotInterval) this.stopSnapshotInterval();
        if (l > 0 && !this.diskUsage.isRunning()) this.diskUsage.start();
        if (l === 0) this.diskUsage.stop();
        if (prev !== l)
            this.logger.info('Observability level changed %d → %d', prev, l);
    }

    shutdownSamplers(): void {
        this.setLevel(0);
        this.initDurations.reset();
    }
}
