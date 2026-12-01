import {Injectable} from '@nestjs/common';
// Per-session Redis Stream — replaces PerClientOutbox for WS event delivery.

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {RedisStream} from '../../../redis/RedisStream';
import {isRedisWriteBackpressureError} from '../../../redis/services/redisCommandBackpressure.service';
import {rateLimiter} from '../../../redis/services/redisServices.service';
import {organizationDeletionFenceKey} from '../../../redis/streamClients';
import {getLogger} from '../../../shared/services/logging/logger';

import type {Redis} from 'ioredis';

export interface SessionEventStreamOptions {
    userId: string;
    organizationId?: string;
    connectionId: string;
    client: Redis;
    readerClient?: Redis;
}

/** What SessionEventStream offers its takers. */
export interface SessionEventStreamContract
    extends Pick<
        SessionEventStream,
        | 'key'
        | 'group'
        | 'consumer'
        | 'stream'
        | 'ensureGroup'
        | 'touch'
        | 'keyExists'
        | 'streamIdIsStale'
        | 'append'
        | 'drop'
    > {}

@Injectable()
export class SessionEventStream implements SessionEventStreamContract {
    private readonly logger = getLogger('session-event-stream');
    private readonly organizationId: string | undefined;
    private readonly client: Redis;
    private readonly redisStream: RedisStream;
    private readonly readerStream: RedisStream;
    private readonly streamGroup: string;
    private readonly streamConsumer: string;
    private readonly streamKey: string;
    private readonly rateCheck: (() => Promise<boolean>) | undefined;
    private destroyed = false;

    constructor(
        opts: SessionEventStreamOptions,
        private readonly recorder: ObservabilityRecorder
    ) {
        this.client = opts.client;
        this.organizationId = opts.organizationId;
        this.streamKey = `${tuning.ws.streamPrefix}:${opts.userId}:${opts.connectionId}`;
        this.redisStream = new RedisStream(opts.client, this.streamKey, {
            maxPendingWrites: tuning.redis.writeMaxPendingCommands,
            ...(opts.organizationId
                ? {organizationFenceKey: organizationDeletionFenceKey()}
                : {})
        });
        this.readerStream = new RedisStream(
            opts.readerClient ?? opts.client,
            this.streamKey
        );
        this.streamGroup = `g:${opts.connectionId}`;
        this.streamConsumer = `c:${opts.connectionId}`;
        this.rateCheck = tuning.redis.rateLimitEnabled
            ? () =>
                  rateLimiter.consume(
                      `xadd:${this.streamKey}`,
                      tuning.redis.rateLimitCapacity,
                      tuning.redis.rateLimitRefillPerSec
                  )
            : undefined;
    }

    get key(): string {
        return this.streamKey;
    }

    get group(): string {
        return this.streamGroup;
    }

    get consumer(): string {
        return this.streamConsumer;
    }

    get stream(): RedisStream {
        return this.readerStream;
    }

    async ensureGroup(startId = '$'): Promise<void> {
        // First attach starts at live tail; resume can start after last seen id.
        await this.redisStream.ensureGroup(this.streamGroup, startId);
    }

    /** Sole owner of the stream TTL: armed at attach, slid by the sender's
     *  periodic heartbeat, re-armed at close. append() never refreshes it.
     *  No-op once dropped, so a late heartbeat can't resurrect a deleted key. */
    async touch(): Promise<void> {
        if (this.destroyed) return;
        await this.redisStream.touch(tuning.ws.streamTtlMs);
    }

    /** True iff the stream key currently exists in Redis. */
    async keyExists(): Promise<boolean> {
        try {
            const n = await this.client.exists(this.streamKey);
            return n > 0;
        } catch (err) {
            this.logger.warn('exists check failed key=%s', this.streamKey, {
                err
            });
            return false;
        }
    }

    /** True iff lastSeenStreamId is older than the oldest entry — caller
     *  must trigger RESYNC because Redis trimmed the entries in between. */
    async streamIdIsStale(lastSeenStreamId: string): Promise<boolean> {
        const oldestId = await this.redisStream.oldestId();
        if (oldestId === null) return false; // empty stream is fine
        return streamIdLessThan(lastSeenStreamId, oldestId);
    }

    /** Resolves true only when the entry reached the stream. */
    async append(kind: string, payload: string): Promise<boolean> {
        if (this.destroyed) return false;
        try {
            // No ttlMs here on purpose: the periodic touch() owns the TTL,
            // so the hot append path stays a single XADD round trip.
            const id = await this.redisStream.append(
                {
                    kind,
                    payload,
                    ...(this.organizationId
                        ? {organizationId: this.organizationId}
                        : {})
                },
                {
                    maxlen: tuning.ws.streamMaxlen,
                    rateCheck: this.rateCheck,
                    rateLabel: 'ws'
                }
            );
            if (id === null) return false;
            this.recorder.incrementLabeledCounter('event_xadd_total', {kind});
            return true;
        } catch (err) {
            this.logAppendFailure(kind, err);
            return false;
        }
    }

    private logAppendFailure(kind: string, err: unknown): void {
        if (isRedisWriteBackpressureError(err)) return;
        this.logger.warn('append failed key=%s kind=%s', this.streamKey, kind, {
            err
        });
    }

    async drop(): Promise<void> {
        this.destroyed = true;
        try {
            await this.redisStream.delete();
        } catch (err) {
            this.logger.warn('drop failed key=%s', this.streamKey, {err});
        }
    }
}

function streamIdLessThan(left: string, right: string): boolean {
    const [leftMs, leftSeq] = splitStreamId(left);
    const [rightMs, rightSeq] = splitStreamId(right);
    if (leftMs !== rightMs) return leftMs < rightMs;
    return leftSeq < rightSeq;
}

function splitStreamId(streamId: string): [number, number] {
    const [ms, seq] = streamId.split('-').map(Number);
    return [Number.isFinite(ms) ? ms : -1, Number.isFinite(seq) ? seq : -1];
}
