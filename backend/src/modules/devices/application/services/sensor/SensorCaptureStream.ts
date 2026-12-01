import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {rateLimiter} from '../../../../../platform/redis/services/redisServices.service';
import {
    blockingStream,
    commandStream
} from '../../../../../platform/redis/streamClients';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {readySensorCaptureStream} from '../ports/sensorCaptureStream.slot';

import type {RedisStream} from '../../../../../platform/redis/RedisStream';
import type {EventRow, NumericRow} from '../../types/sensor/sensorRows';
export const SENSOR_CAPTURE_STREAM_SCHEMA = 'sensor-capture-v1';
export const SENSOR_CAPTURE_STREAM_SCHEMA_V2 = 'sensor-capture-v2';

export interface SensorCaptureBatch {
    numeric: NumericRow[];
    events: EventRow[];
}

export interface IdentifiedSensorCaptureBatch extends SensorCaptureBatch {
    batchId: string;
}

/** What SensorCaptureStream offers its takers. */
export interface SensorCaptureStreamContract
    extends Pick<
        SensorCaptureStream,
        | 'appendSensorCaptureBatch'
        | 'getSensorCaptureDrainerStream'
        | 'resetSensorCaptureStreamForTests'
    > {}

@Injectable()
export class SensorCaptureStream implements SensorCaptureStreamContract {
    private readonly logger = getLogger('sensor-capture-stream');

    private stream: RedisStream | undefined;

    private drainerStream: RedisStream | undefined;

    private lastSaturationCheckMs = 0;

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private getStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream(
                'sensor-capture',
                tuning.sensorCapture.streamKey
            );
        }
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'sensor-capture',
                tuning.sensorCapture.streamKey
            );
        }
        return this.drainerStream;
    }

    private async observeSaturation(current: RedisStream): Promise<void> {
        const interval = tuning.sensorCapture.streamSaturationCheckMs;
        if (interval <= 0) return;
        const now = Date.now();
        if (now - this.lastSaturationCheckMs < interval) return;
        this.lastSaturationCheckMs = now;
        let depth: number;
        try {
            depth = await current.length();
        } catch (error) {
            this.logger.debug(
                'sensor-capture saturation probe failed after append: %s',
                error instanceof Error ? error.message : String(error)
            );
            return;
        }
        this.observabilityRecorder.setLabeledGauge(
            'stream_length',
            {stream: 'sensor-capture'},
            depth
        );
        if (depth < tuning.sensorCapture.streamMaxlen) return;
        this.observabilityRecorder.incrementCounter(
            'sensor_capture_stream_saturated'
        );
        this.logger.error(
            'sensor-capture stream saturated depth=%d cap=%d — accepted history remains queued; restore drainer throughput',
            depth,
            tuning.sensorCapture.streamMaxlen
        );
    }

    async appendSensorCaptureBatch(
        batch: IdentifiedSensorCaptureBatch
    ): Promise<void> {
        if (batch.numeric.length === 0 && batch.events.length === 0) return;
        const current = this.getStream();
        const id = await current.appendIfBelowCap(
            {
                schema: SENSOR_CAPTURE_STREAM_SCHEMA_V2,
                batchId: batch.batchId,
                numeric: JSON.stringify(batch.numeric),
                events: JSON.stringify(batch.events),
                createdAt: new Date().toISOString()
            },
            {
                cap: tuning.sensorCapture.streamMaxlen,
                ttlMs: tuning.sensorCapture.streamTtlMs,
                rateCheck: tuning.redis.rateLimitEnabled
                    ? () =>
                          rateLimiter.consume(
                              `xadd:${tuning.sensorCapture.streamKey}`,
                              tuning.redis.rateLimitCapacity,
                              tuning.redis.rateLimitRefillPerSec
                          )
                    : undefined,
                rateLabel: 'sensor_capture'
            }
        );
        if (id === null) {
            this.observabilityRecorder.incrementCounter(
                'sensor_capture_stream_capacity_rejected_total'
            );
            throw new Error(
                `sensor-capture stream at capacity (${tuning.sensorCapture.streamMaxlen})`
            );
        }
        this.observabilityRecorder.incrementCounter(
            'sensor_capture_stream_appends'
        );
        this.observabilityRecorder.incrementCounter(
            'sensor_capture_rows_accepted_total',
            batch.numeric.length + batch.events.length
        );
        await this.observeSaturation(current);
    }

    getSensorCaptureDrainerStream(): RedisStream {
        return this.getDrainerStream();
    }

    resetSensorCaptureStreamForTests(): void {
        this.stream = undefined;
        this.drainerStream = undefined;
        this.lastSaturationCheckMs = 0;
    }
}

export function appendSensorCaptureBatch(
    ...args: Parameters<SensorCaptureStream['appendSensorCaptureBatch']>
): ReturnType<SensorCaptureStream['appendSensorCaptureBatch']> {
    return readySensorCaptureStream().appendSensorCaptureBatch(...args);
}

export function getSensorCaptureDrainerStream(
    ...args: Parameters<SensorCaptureStream['getSensorCaptureDrainerStream']>
): ReturnType<SensorCaptureStream['getSensorCaptureDrainerStream']> {
    return readySensorCaptureStream().getSensorCaptureDrainerStream(...args);
}

export function resetSensorCaptureStreamForTests(
    ...args: Parameters<SensorCaptureStream['resetSensorCaptureStreamForTests']>
): ReturnType<SensorCaptureStream['resetSensorCaptureStreamForTests']> {
    return readySensorCaptureStream().resetSensorCaptureStreamForTests(...args);
}
