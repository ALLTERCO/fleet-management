// Single status Redis Stream API. The old "overflow" names are compatibility
// wrappers; normal Redis-first status writes use this same path.
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {isRedisWriteBackpressureError} from '../../../../../platform/redis/services/redisCommandBackpressure.service';
import {rateLimiter} from '../../../../../platform/redis/services/redisServices.service';
import {
    blockingStream,
    commandStream
} from '../../../../../platform/redis/streamClients';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {withTimeout} from '../../../../../platform/shared/services/withTimeout';

import type {RedisStream} from '../../../../../platform/redis/RedisStream';
import type {
    StatusBatch,
    StatusBatchReceipt,
    StatusSourceDevice
} from '../../../public/types/devices.batchCoalescer.types';

const SCHEMA = 'status-batch-v2';
// Status retention; window plus stream TTL must stay below the 72 h receipts in 20215_status_batch_receipt.sql.
export const STATUS_STREAM_WINDOW_MS = 24 * 3_600_000;

export type StatusPressure = 'normal' | 'warning' | 'critical' | 'full';

export function statusPressure(depth: number, maxlen: number): StatusPressure {
    if (maxlen <= 0) return 'normal';
    const percent = (depth / maxlen) * 100;
    if (percent >= 100) return 'full';
    if (percent >= 85) return 'critical';
    if (percent >= 70) return 'warning';
    return 'normal';
}

export interface AppendStatusBatchInput {
    batch: StatusBatch;
    organizationIds?: readonly string[];
    sourceDevices?: readonly StatusSourceDevice[];
    receipt?: StatusBatchReceipt;
}

function statusStreamFields(
    input: AppendStatusBatchInput
): Record<string, string> {
    const fields: Record<string, string> = {
        schema: SCHEMA,
        batch: JSON.stringify(input.batch),
        sourceDevices: JSON.stringify(input.sourceDevices ?? []),
        createdAt: new Date().toISOString()
    };
    if (input.organizationIds && input.organizationIds.length > 0) {
        fields.organizationIds = JSON.stringify([...input.organizationIds]);
    }
    if (input.receipt) {
        fields.batchId = input.receipt.batchId;
        fields.firstChunk = String(input.receipt.firstChunk);
        fields.chunkRows = String(input.receipt.chunkRows);
    }
    return fields;
}

/** What StatusStream offers its takers. */
export interface StatusStreamContract
    extends Pick<
        StatusStream,
        | 'appendStatusBatch'
        | 'appendStatusBatchBestEffort'
        | 'appendStatusFieldsBestEffort'
        | 'getStatusStream'
        | 'getStatusDrainerStream'
        | 'resetSaturationStateForTests'
        | 'resetForTests'
    > {}

@Injectable()
export class StatusStream implements StatusStreamContract {
    private readonly logger = getLogger('status-stream');

    private stream: RedisStream | undefined;

    private drainerStream: RedisStream | undefined;

    private lastSaturationCheckMs = 0;

    private lastPressure: StatusPressure = 'normal';

    constructor(private readonly recorder: ObservabilityRecorder) {}

    private recordPressure(depth: number, trimmed: number): void {
        const maxlen = tuning.status.streamMaxlen;
        const percent = maxlen > 0 ? (depth / maxlen) * 100 : 0;
        const pressure = statusPressure(depth, maxlen);
        this.recorder.setGauge('status_stream_fill_percent', percent);
        this.recorder.setGauge(
            'status_stream_warning',
            pressure === 'normal' ? 0 : 1
        );
        this.recorder.setGauge(
            'status_stream_critical',
            pressure === 'critical' || pressure === 'full' ? 1 : 0
        );
        this.recorder.setGauge(
            'status_stream_full',
            pressure === 'full' ? 1 : 0
        );
        this.recorder.setLabeledGauge(
            'stream_length',
            {stream: 'status-telemetry'},
            depth
        );
        if (trimmed > 0) {
            this.recorder.incrementCounter(
                'status_stream_trimmed_entries_total',
                trimmed
            );
            this.recorder.incrementCounter('status_stream_trim_events_total');
        }
        if (pressure === this.lastPressure) return;
        this.lastPressure = pressure;
        const message =
            'status telemetry pressure=%s depth=%d cap=%d fill=%d%% trimmed=%d';
        const args: [StatusPressure, number, number, number, number] = [
            pressure,
            depth,
            maxlen,
            Math.floor(percent),
            trimmed
        ];
        if (pressure === 'critical' || pressure === 'full') {
            this.logger.error(message, ...args);
        } else if (pressure === 'warning') {
            this.logger.warn(message, ...args);
        } else {
            this.logger.info(message, ...args);
        }
    }

    private getStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream('status', tuning.status.streamKey);
        }
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'status',
                tuning.status.streamKey
            );
        }
        return this.drainerStream;
    }

    private async observeSaturation(s: RedisStream): Promise<void> {
        const interval = tuning.status.streamSaturationCheckMs;
        if (interval <= 0) return;
        const now = Date.now();
        if (now - this.lastSaturationCheckMs < interval) return;
        this.lastSaturationCheckMs = now;
        let depth: number;
        try {
            // The batch is already appended; a slow probe must not hold the flush.
            depth = await withTimeout(
                () => s.length(),
                tuning.status.redisAppendTimeoutMs,
                'status stream length'
            );
        } catch (err) {
            this.logger.debug('status stream saturation probe failed', {err});
            return;
        }
        if (depth < tuning.status.streamMaxlen) return;
        this.recorder.incrementCounter('status_overflow_saturated');
        this.logger.warn(
            'status stream saturated depth=%d cap=%d — approximate MAXLEN may trim un-drained entries; raise FM_STATUS_STREAM_MAXLEN or restore drainer throughput',
            depth,
            tuning.status.streamMaxlen
        );
    }

    private async appendTracked(
        s: RedisStream,
        fields: Record<string, string>
    ): Promise<string | null> {
        // ioredis may hold a write until Redis returns; bound it for the fallback.
        const result = await withTimeout(
            () =>
                s.appendAndCountTrim(fields, {
                    maxlen: tuning.status.streamMaxlen,
                    ttlMs: tuning.status.streamTtlMs,
                    windowMs: STATUS_STREAM_WINDOW_MS,
                    rateCheck: tuning.redis.rateLimitEnabled
                        ? () =>
                              rateLimiter.consume(
                                  `xadd:${tuning.status.streamKey}`,
                                  tuning.redis.rateLimitCapacity,
                                  tuning.redis.rateLimitRefillPerSec
                              )
                        : undefined,
                    rateLabel: 'status'
                }),
            tuning.status.redisAppendTimeoutMs,
            'status stream append'
        );
        if (result) this.recordPressure(result.length, result.trimmed);
        return result?.id ?? null;
    }

    async appendStatusBatch(input: AppendStatusBatchInput): Promise<void> {
        const s = this.getStream();
        const id = await this.appendTracked(s, statusStreamFields(input));
        // Returning here reported success for a batch that was never written, so
        // the caller acknowledged it and never re-queued. Throw, like the sensor
        // and device-event streams, and let the caller decide to retry or spill.
        if (id === null) {
            this.recorder.incrementCounter('status_stream_degraded');
            throw new Error(
                'status stream refused the append; batch not stored'
            );
        }
        this.recorder.incrementCounter('status_stream_appends');
        await this.observeSaturation(s);
    }

    async appendStatusBatchBestEffort(
        input: AppendStatusBatchInput
    ): Promise<void> {
        try {
            await this.appendStatusBatch(input);
        } catch (err) {
            this.recorder.incrementCounter('status_stream_append_errors');
            if (isRedisWriteBackpressureError(err)) return;
            this.logger.error('status stream append failed', {err});
        }
    }

    async appendStatusFieldsBestEffort(
        fields: Record<string, string>
    ): Promise<void> {
        const s = this.getStream();
        try {
            const id = await this.appendTracked(s, fields);
            if (id !== null) {
                this.recorder.incrementCounter('status_overflow_spilled');
                await this.observeSaturation(s);
            }
        } catch (err) {
            this.recorder.incrementCounter('status_overflow_spill_errors');
            if (isRedisWriteBackpressureError(err)) return;
            this.logger.error('status spill failed', {err});
        }
    }

    getStatusStream(): RedisStream {
        return this.getStream();
    }

    getStatusDrainerStream(): RedisStream {
        return this.getDrainerStream();
    }

    resetSaturationStateForTests(): void {
        this.lastSaturationCheckMs = 0;
        this.lastPressure = 'normal';
    }

    resetForTests(): void {
        this.stream = undefined;
        this.drainerStream = undefined;
    }
}
