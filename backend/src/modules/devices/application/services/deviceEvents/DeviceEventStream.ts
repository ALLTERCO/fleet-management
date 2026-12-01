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

import type {RedisStream} from '../../../../../platform/redis/RedisStream';
import type {DeviceEventEntry} from './deviceEventRow';
export const DEVICE_EVENT_STREAM_SCHEMA = 'device-event-v1';

function eventFields(
    entries: readonly DeviceEventEntry[]
): Record<string, string> {
    return {
        schema: DEVICE_EVENT_STREAM_SCHEMA,
        entries: JSON.stringify(entries),
        createdAt: new Date().toISOString()
    };
}

async function appendEntries(
    s: RedisStream,
    messages: Record<string, string>[]
): Promise<Array<string | null>> {
    // Do not wrap an uncancellable Redis write in a local timeout. Once EVAL
    // is sent, a timeout cannot tell whether Redis committed it; reporting a
    // failure would make a retry either lose or duplicate durable events.
    // RedisStream's pending-command guard bounds memory while the command
    // remains the single authoritative result.
    return s.appendEachIfBelowCap(messages, {
        cap: tuning.deviceEvents.streamMaxlen,
        ttlMs: tuning.deviceEvents.streamTtlMs,
        rateCheck: tuning.redis.rateLimitEnabled
            ? () =>
                  rateLimiter.consume(
                      `xadd:${tuning.deviceEvents.streamKey}`,
                      tuning.redis.rateLimitCapacity,
                      tuning.redis.rateLimitRefillPerSec
                  )
            : undefined,
        rateLabel: 'device_event'
    });
}

/** What DeviceEventStream offers its takers. */
export interface DeviceEventStreamContract
    extends Pick<
        DeviceEventStream,
        | 'appendDeviceEventMessages'
        | 'appendDeviceEventEntriesBestEffort'
        | 'getDeviceEventStream'
        | 'getDeviceEventDrainerStream'
        | 'resetForTests'
    > {}

@Injectable()
export class DeviceEventStream implements DeviceEventStreamContract {
    private readonly logger = getLogger('device-event-stream');

    private stream: RedisStream | undefined;

    private drainerStream: RedisStream | undefined;

    private lastSaturationCheckMs = 0;

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private getStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream(
                'device-event',
                tuning.deviceEvents.streamKey
            );
        }
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'device-event',
                tuning.deviceEvents.streamKey
            );
        }
        return this.drainerStream;
    }

    private async observeSaturation(s: RedisStream): Promise<void> {
        const interval = tuning.deviceEvents.streamSaturationCheckMs;
        if (interval <= 0) return;
        const now = Date.now();
        if (now - this.lastSaturationCheckMs < interval) return;
        this.lastSaturationCheckMs = now;
        let depth: number;
        try {
            depth = await s.length();
        } catch (err) {
            this.logger.debug('device-event stream saturation probe failed', {
                err
            });
            return;
        }
        if (depth < tuning.deviceEvents.streamMaxlen) return;
        this.observabilityRecorder.incrementCounter(
            'device_event_stream_saturated'
        );
        this.logger.warn(
            'device-event stream saturated depth=%d cap=%d — new event batches are rejected without trimming accepted events; restore drainer throughput',
            depth,
            tuning.deviceEvents.streamMaxlen
        );
    }

    // One Redis call, one stream entry per message: a bad message poisons only
    // its own rows in the drainer. true per message that was stored.
    async appendDeviceEventMessages(
        messages: ReadonlyArray<readonly DeviceEventEntry[]>
    ): Promise<boolean[]> {
        const s = this.getStream();
        const ids = await appendEntries(s, messages.map(eventFields));
        const refused = ids.filter((id) => id === null).length;
        if (refused > 0) {
            this.observabilityRecorder.incrementCounter(
                'device_event_stream_degraded',
                refused
            );
            // The append already ran; a failed probe must not fail stored messages.
            const depth = await s.length().catch((err: unknown) => {
                this.logger.debug('device-event stream length probe failed', {
                    err
                });
                return 0;
            });
            if (depth >= tuning.deviceEvents.streamMaxlen) {
                this.observabilityRecorder.incrementCounter(
                    'device_event_stream_capacity_rejected_total',
                    refused
                );
            }
        }
        if (refused < ids.length) {
            this.observabilityRecorder.incrementCounter(
                'device_event_stream_appends',
                ids.length - refused
            );
        }
        await this.observeSaturation(s);
        return ids.map((id) => id !== null);
    }

    async appendDeviceEventEntriesBestEffort(
        entries: readonly DeviceEventEntry[]
    ): Promise<void> {
        let stored = false;
        let reason: 'refused' | 'error' = 'refused';
        try {
            [stored] = await this.appendDeviceEventMessages([entries]);
        } catch (err) {
            if (!isRedisWriteBackpressureError(err)) {
                reason = 'error';
                this.logger.error('device-event stream append failed', {err});
            }
        }
        if (!stored) {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_event_stream_append_errors',
                {reason}
            );
        }
    }

    getDeviceEventStream(): RedisStream {
        return this.getStream();
    }

    getDeviceEventDrainerStream(): RedisStream {
        return this.getDrainerStream();
    }

    resetForTests(): void {
        this.stream = undefined;
        this.drainerStream = undefined;
    }
}
