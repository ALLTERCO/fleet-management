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
import {readySnapshotStream} from '../ports/snapshotStream.slot';

import type {RedisStream} from '../../../../../platform/redis/RedisStream';
import type {ShellyDeviceExternal} from '../../../../../platform/rpc/types';
import type {DeviceFence} from '../../../public/types/devices.fence.types';
export const DEVICE_SNAPSHOT_SCHEMA = 'device-snapshot-v1';

export interface DeviceSnapshotEntry {
    externalId: string;
    jdoc: ShellyDeviceExternal;
    organizationId?: string;
    // The connection that saved it; the leader drainer writes it later.
    fence?: DeviceFence;
}

function snapshotFields(entry: DeviceSnapshotEntry): Record<string, string> {
    const fields: Record<string, string> = {
        schema: DEVICE_SNAPSHOT_SCHEMA,
        externalId: entry.externalId,
        jdoc: JSON.stringify(entry.jdoc),
        createdAt: new Date().toISOString()
    };
    if (entry.organizationId) fields.organizationId = entry.organizationId;
    if (entry.fence) fields.fence = JSON.stringify(entry.fence);
    return fields;
}

/** What SnapshotStream offers its takers. */
export interface SnapshotStreamContract
    extends Pick<
        SnapshotStream,
        | 'appendDeviceSnapshot'
        | 'appendDeviceSnapshotBestEffort'
        | 'getDeviceSnapshotStream'
        | 'getDeviceSnapshotDrainerStream'
        | 'resetSaturationStateForTests'
        | 'resetForTests'
    > {}

@Injectable()
export class SnapshotStream implements SnapshotStreamContract {
    private readonly logger = getLogger('device-snapshot-stream');

    private stream: RedisStream | undefined;

    private drainerStream: RedisStream | undefined;

    private lastSaturationCheckMs = 0;

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private getStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream(
                'snapshot',
                tuning.deviceSnapshot.streamKey
            );
        }
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'snapshot',
                tuning.deviceSnapshot.streamKey
            );
        }
        return this.drainerStream;
    }

    private async observeSaturation(s: RedisStream): Promise<void> {
        const interval = tuning.deviceSnapshot.streamSaturationCheckMs;
        if (interval <= 0) return;
        const now = Date.now();
        if (now - this.lastSaturationCheckMs < interval) return;
        this.lastSaturationCheckMs = now;
        let depth: number;
        try {
            depth = await s.length();
        } catch (err) {
            this.logger.debug(
                'device snapshot stream saturation probe failed',
                {err}
            );
            return;
        }
        if (depth < tuning.deviceSnapshot.streamMaxlen) return;
        this.observabilityRecorder.incrementCounter(
            'device_snapshot_stream_saturated'
        );
        this.logger.warn(
            'device snapshot stream saturated depth=%d cap=%d — raise FM_DEVICE_SNAPSHOT_STREAM_MAXLEN or restore drainer throughput',
            depth,
            tuning.deviceSnapshot.streamMaxlen
        );
    }

    private async appendSnapshot(
        s: RedisStream,
        fields: Record<string, string>
    ): Promise<string | null> {
        // Await Redis' actual result. A local timeout cannot cancel XADD and would
        // turn a late success into an ambiguous failure. The shared RedisStream
        // pending-command guard is the bounded backpressure mechanism.
        return s.append(fields, {
            maxlen: tuning.deviceSnapshot.streamMaxlen,
            ttlMs: tuning.deviceSnapshot.streamTtlMs,
            rateCheck: tuning.redis.rateLimitEnabled
                ? () =>
                      rateLimiter.consume(
                          `xadd:${tuning.deviceSnapshot.streamKey}`,
                          tuning.redis.rateLimitCapacity,
                          tuning.redis.rateLimitRefillPerSec
                      )
                : undefined,
            rateLabel: 'device_snapshot'
        });
    }

    async appendDeviceSnapshot(entry: DeviceSnapshotEntry): Promise<void> {
        const s = this.getStream();
        const id = await this.appendSnapshot(s, snapshotFields(entry));
        if (id === null) {
            this.observabilityRecorder.incrementCounter(
                'device_snapshot_stream_degraded'
            );
            return;
        }
        this.observabilityRecorder.incrementCounter(
            'device_snapshot_stream_appends'
        );
        await this.observeSaturation(s);
    }

    async appendDeviceSnapshotBestEffort(
        entry: DeviceSnapshotEntry
    ): Promise<void> {
        try {
            await this.appendDeviceSnapshot(entry);
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'device_snapshot_stream_append_errors'
            );
            if (isRedisWriteBackpressureError(err)) return;
            this.logger.error('device snapshot stream append failed', {err});
        }
    }

    getDeviceSnapshotStream(): RedisStream {
        return this.getStream();
    }

    getDeviceSnapshotDrainerStream(): RedisStream {
        return this.getDrainerStream();
    }

    resetSaturationStateForTests(): void {
        this.lastSaturationCheckMs = 0;
    }

    resetForTests(): void {
        this.stream = undefined;
        this.drainerStream = undefined;
    }
}

export function appendDeviceSnapshot(
    ...args: Parameters<SnapshotStream['appendDeviceSnapshot']>
): ReturnType<SnapshotStream['appendDeviceSnapshot']> {
    return readySnapshotStream().appendDeviceSnapshot(...args);
}

export function appendDeviceSnapshotBestEffort(
    ...args: Parameters<SnapshotStream['appendDeviceSnapshotBestEffort']>
): ReturnType<SnapshotStream['appendDeviceSnapshotBestEffort']> {
    return readySnapshotStream().appendDeviceSnapshotBestEffort(...args);
}

export function getDeviceSnapshotStream(
    ...args: Parameters<SnapshotStream['getDeviceSnapshotStream']>
): ReturnType<SnapshotStream['getDeviceSnapshotStream']> {
    return readySnapshotStream().getDeviceSnapshotStream(...args);
}

export function getDeviceSnapshotDrainerStream(
    ...args: Parameters<SnapshotStream['getDeviceSnapshotDrainerStream']>
): ReturnType<SnapshotStream['getDeviceSnapshotDrainerStream']> {
    return readySnapshotStream().getDeviceSnapshotDrainerStream(...args);
}

export function resetSaturationStateForTests(
    ...args: Parameters<SnapshotStream['resetSaturationStateForTests']>
): ReturnType<SnapshotStream['resetSaturationStateForTests']> {
    return readySnapshotStream().resetSaturationStateForTests(...args);
}

export function resetForTests(
    ...args: Parameters<SnapshotStream['resetForTests']>
): ReturnType<SnapshotStream['resetForTests']> {
    return readySnapshotStream().resetForTests(...args);
}
