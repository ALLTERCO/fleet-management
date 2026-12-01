// Periodic XLEN probe. Raises `fm_stream_overflow_total{stream}` when XLEN
// drifts past MAXLEN × ratio (MAXLEN is approximate — XADD MAXLEN ~ trims
// lazily, so transient overshoot is expected; the ratio guards real growth).
// Also probes Redis memory/eviction each tick (fm_redis_* gauges) so the
// REDIS_MAX_MEMORY headroom — shared by every stream — stays visible.

import {Injectable} from '@nestjs/common';

import * as Observability from '../../observability/Observability';
import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {
    type CategoryLogger,
    getLogger
} from '../../shared/services/logging/logger';

import type {Redis} from 'ioredis';
import type {GaugeName} from '../../observability/services/counters';

export interface RedisRuntimeSnapshot {
    version: string;
    evictionPolicy: string;
    aofEnabled: boolean | null;
    lastSuccessfulAtSeconds: number;
}

const unknownSnapshot: RedisRuntimeSnapshot = {
    version: 'unknown',
    evictionPolicy: 'unknown',
    aofEnabled: null,
    lastSuccessfulAtSeconds: -1
};

export interface MonitoredStream {
    key: string;
    maxlen: number;
    label: string;
}

// Exported for unit-testing without touching the timer.
export async function probeStream(
    client: Redis,
    stream: MonitoredStream,
    overflowRatio: number,
    logger: CategoryLogger = getLogger('stream-health-monitor')
): Promise<void> {
    let len: number;
    try {
        len = await client.xlen(stream.key);
    } catch (err) {
        logger.warn('xlen failed for %s', stream.key, {err});
        return;
    }
    Observability.setLabeledGauge('stream_length', {stream: stream.label}, len);
    if (len > stream.maxlen * overflowRatio) {
        Observability.incrementLabeledCounter('stream_overflow_total', {
            stream: stream.label
        });
        logger.warn(
            'stream %s past cap: len=%d maxlen=%d ratio=%s',
            stream.label,
            len,
            stream.maxlen,
            overflowRatio.toFixed(2)
        );
    }
}

// Extract one numeric field from a redis INFO section ("field:value" lines).
function parseInfoField(info: string, field: string): number {
    const m = info.match(new RegExp(`^${field}:(.+)$`, 'm'));
    return m ? Number(m[1]) : Number.NaN;
}

function parseInfoString(info: string, field: string): string {
    const match = info.match(new RegExp(`^${field}:(.+)$`, 'm'));
    return match?.[1]?.trim() ?? '';
}

/** What callers ask of the stream health monitor; StreamHealthMonitor implements it. */
export interface StreamHealthMonitorPort {
    start(
        client: Redis,
        streams: ReadonlyArray<MonitoredStream>,
        intervalMs: number,
        overflowRatio: number
    ): void;
    stop(): void;
    runtimeSnapshot(): RedisRuntimeSnapshot;
    probeRedisMemory(client: Redis, nowMs?: number): Promise<void>;
}

/** Polls stream lengths and Redis memory, and holds the latest Redis runtime reading. */
@Injectable()
export class StreamHealthMonitor implements StreamHealthMonitorPort {
    private readonly logger = getLogger('stream-health-monitor');
    private timer: NodeJS.Timeout | null = null;
    private tickRunning = false;
    private snapshot: RedisRuntimeSnapshot = unknownSnapshot;

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    /** The latest Redis version, eviction policy and durability, or unknown until the first probe. */
    runtimeSnapshot(): RedisRuntimeSnapshot {
        return this.snapshot;
    }

    resetRuntimeSnapshotForTests(): void {
        this.snapshot = unknownSnapshot;
    }

    // Redis memory + eviction telemetry. A non-zero evicted-keys rate means the
    // maxmemory cap is being hit — the signal that the streams have outgrown
    // REDIS_MAX_MEMORY. Exported for unit-testing without the timer.
    async probeRedisMemory(client: Redis, nowMs = Date.now()): Promise<void> {
        let mem: string;
        let stats: string;
        let server: string;
        let persistence: string;
        try {
            [mem, stats, server, persistence] = await Promise.all([
                client.info('memory'),
                client.info('stats'),
                client.info('server'),
                client.info('persistence')
            ]);
        } catch (err) {
            this.logger.warn('redis info failed', {err});
            return;
        }
        const readings: ReadonlyArray<readonly [GaugeName, number]> = [
            ['redis_used_memory_bytes', parseInfoField(mem, 'used_memory')],
            ['redis_maxmemory_bytes', parseInfoField(mem, 'maxmemory')],
            [
                'redis_mem_fragmentation_ratio',
                parseInfoField(mem, 'mem_fragmentation_ratio')
            ],
            ['redis_evicted_keys', parseInfoField(stats, 'evicted_keys')]
        ];
        for (const [name, value] of readings) {
            if (Number.isFinite(value))
                this.observabilityRecorder.setGauge(name, value);
        }
        const aofEnabled = parseInfoField(persistence, 'aof_enabled');
        this.snapshot = {
            version: parseInfoString(server, 'redis_version') || 'unknown',
            evictionPolicy:
                parseInfoString(mem, 'maxmemory_policy') || 'unknown',
            aofEnabled: Number.isFinite(aofEnabled) ? aofEnabled === 1 : null,
            lastSuccessfulAtSeconds: Math.floor(nowMs / 1000)
        };
        this.observabilityRecorder.setGauge(
            'redis_last_success_timestamp_seconds',
            Math.floor(Date.now() / 1000)
        );
    }

    start(
        client: Redis,
        streams: ReadonlyArray<MonitoredStream>,
        intervalMs: number,
        overflowRatio: number
    ): void {
        if (this.timer !== null) return;
        this.timer = setInterval(() => {
            void this.tick(client, streams, overflowRatio);
        }, intervalMs);
        this.timer.unref?.();
        void this.tick(client, streams, overflowRatio);
        this.logger.info(
            'started monitor for %d stream(s) every %dms',
            streams.length,
            intervalMs
        );
    }

    stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    onModuleDestroy(): void {
        this.stop();
    }

    private async tick(
        client: Redis,
        streams: ReadonlyArray<MonitoredStream>,
        overflowRatio: number
    ): Promise<void> {
        if (this.tickRunning) return;
        this.tickRunning = true;
        try {
            await this.probeRedisMemory(client);
            for (const stream of streams) {
                await probeStream(client, stream, overflowRatio, this.logger);
            }
        } finally {
            this.tickRunning = false;
        }
    }
}
