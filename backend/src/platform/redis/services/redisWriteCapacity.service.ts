import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import * as Observability from '../../observability/Observability';
import {recordRedisWritePendingAtAdmit} from '../../observability/services/redisWriteMetrics';
import {
    type RedisCommandQueueName,
    RedisQueueIntrospectionError,
    RedisWriteBackpressureError
} from '../types/redisCommandBackpressure.types';

import type {Redis} from 'ioredis';

type RedisCommandQueues = Partial<
    Record<RedisCommandQueueName, {length?: unknown}>
>;

/** What RedisWriteCapacity offers its takers. */
export interface RedisWriteCapacityContract
    extends Pick<RedisWriteCapacity, 'pending' | 'run'> {}

/** Bounds the concurrent Redis writes per connection and lane, and counts their outcome. */
@Injectable()
export class RedisWriteCapacity implements RedisWriteCapacityContract {
    // Active writes per connection, per lane: a lane is refused at its own
    // maximum, the connection only at the process-wide setting.
    private readonly activeWritesByClient = new WeakMap<
        Redis,
        Map<string, number>
    >();
    private readonly maximumDurationMsByLane = new Map<string, number>();

    pending(client: Redis): number {
        // ioredis exposes these queues at runtime but declares them private.
        const queued = client as unknown as RedisCommandQueues;
        return (
            this.queueLength(queued, 'commandQueue') +
            this.queueLength(queued, 'offlineQueue')
        );
    }

    private queueLength(
        client: RedisCommandQueues,
        queue: RedisCommandQueueName
    ): number {
        const length = client[queue]?.length;
        if (
            typeof length !== 'number' ||
            !Number.isSafeInteger(length) ||
            length < 0
        ) {
            // Fail closed. Treating an unknown ioredis shape as an empty queue
            // silently removes the memory-safety guard after a dependency upgrade.
            throw new RedisQueueIntrospectionError(queue);
        }
        return length;
    }

    private lanesOf(client: Redis): Map<string, number> {
        let lanes = this.activeWritesByClient.get(client);
        if (!lanes) {
            lanes = new Map();
            this.activeWritesByClient.set(client, lanes);
        }
        return lanes;
    }

    private activeWrites(client: Redis): number {
        let total = 0;
        for (const active of this.activeWritesByClient.get(client)?.values() ??
            []) {
            total += active;
        }
        return total;
    }

    private release(client: Redis, lane: string): void {
        const lanes = this.lanesOf(client);
        const active = lanes.get(lane) ?? 0;
        if (active <= 1) lanes.delete(lane);
        else lanes.set(lane, active - 1);
    }

    /**
     * Run one Redis write chain under its lane's concurrency bound.
     *
     * The reservation is taken before `write` is called and is held until its
     * promise settles. That closes the check-then-yield race where many async
     * callers could all observe an empty ioredis queue before any command was
     * enqueued. The callback must issue its first Redis command synchronously;
     * subsequent awaited commands remain covered by the same reservation.
     */
    run<T>(
        client: Redis,
        maximum: number,
        lane: string,
        write: () => Promise<T>
    ): Promise<T> {
        if (maximum <= 0) return write();
        const connectionPending = Math.max(
            this.pending(client),
            this.activeWrites(client)
        );
        const connectionMaximum = Math.max(
            maximum,
            tuning.redis.writeMaxPendingCommands
        );
        const pending = this.lanesOf(client).get(lane) ?? 0;
        Observability.setLabeledGauge(
            'redis_write_capacity_commands',
            {lane},
            maximum
        );
        Observability.setLabeledGauge(
            'redis_write_pending_commands',
            {lane},
            pending
        );
        if (pending >= maximum || connectionPending >= connectionMaximum) {
            Observability.incrementLabeledCounter(
                'redis_write_backpressure_rejected_total',
                {lane}
            );
            return Promise.reject(
                pending >= maximum
                    ? new RedisWriteBackpressureError(lane, pending, maximum)
                    : new RedisWriteBackpressureError(
                          lane,
                          connectionPending,
                          connectionMaximum
                      )
            );
        }
        const startedAt = this.admit(client, lane, pending);
        return this.track(client, lane, startedAt, write);
    }

    private admit(client: Redis, lane: string, pending: number): number {
        const active = pending + 1;
        this.lanesOf(client).set(lane, active);
        Observability.setLabeledGauge(
            'redis_write_pending_commands',
            {lane},
            Math.max(pending, active)
        );
        Observability.incrementLabeledCounter('redis_write_admitted_total', {
            lane
        });
        recordRedisWritePendingAtAdmit(lane, active);
        return performance.now();
    }

    private track<T>(
        client: Redis,
        lane: string,
        startedAt: number,
        write: () => Promise<T>
    ): Promise<T> {
        let result: Promise<T>;
        try {
            result = write();
        } catch (err) {
            this.recordCompletion(client, lane, startedAt, 'error');
            throw err;
        }
        return Promise.resolve(result).then(
            (value) => {
                this.recordCompletion(client, lane, startedAt, 'success');
                return value;
            },
            (err: unknown) => {
                this.recordCompletion(client, lane, startedAt, 'error');
                throw err;
            }
        );
    }

    private recordCompletion(
        client: Redis,
        lane: string,
        startedAt: number,
        outcome: 'success' | 'error'
    ): void {
        const durationMs = performance.now() - startedAt;
        this.release(client, lane);
        Observability.incrementLabeledCounter('redis_write_completed_total', {
            lane,
            outcome
        });
        Observability.incrementLabeledCounter(
            'redis_write_duration_ms_total',
            {lane},
            durationMs
        );
        const maximum = Math.max(
            this.maximumDurationMsByLane.get(lane) ?? 0,
            durationMs
        );
        this.maximumDurationMsByLane.set(lane, maximum);
        Observability.setLabeledGauge(
            'redis_write_duration_ms_max',
            {lane},
            maximum
        );
        Observability.setLabeledGauge(
            'redis_write_pending_commands',
            {lane},
            this.lanesOf(client).get(lane) ?? 0
        );
    }
}
