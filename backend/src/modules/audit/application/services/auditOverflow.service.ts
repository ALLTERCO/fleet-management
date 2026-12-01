// Stream-backed DLQ for audit entries that overflow the in-memory queue.
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {incrementCounter} from '@platform/observability/Observability';
import {isRedisWriteBackpressureError} from '@platform/redis/services/redisCommandBackpressure.service';
import {rateLimiter} from '@platform/redis/services/redisServices.service';
import {blockingStream, commandStream} from '@platform/redis/streamClients';
import {getLogger} from '@platform/shared/services/logging/logger';

import {AUDIT_METRIC} from '../types/auditMetrics.types';

import type {RedisStream} from '@platform/redis/RedisStream';
import type {AuditOverflowStore} from '../types/audit.interfaces';
import type {AuditLogEntry} from './AuditLogger';

/** The overflow stream and the spills still writing to it. */
@Injectable()
export class AuditOverflowService implements AuditOverflowStore {
    private readonly logger = getLogger('audit-overflow');
    private stream: RedisStream | undefined;
    private drainerStream: RedisStream | undefined;
    private lastSaturationCheckMs = 0;
    // In-flight spill tracker. fire-and-forget callers add their promise here so
    // shutdown can wait for all pending stream writes to land before Redis quits.
    private readonly inFlight = new Set<Promise<boolean>>();

    // Resolves true once the entry is in the stream; never rejects.
    public async spillAuditEntry(entry: AuditLogEntry): Promise<boolean> {
        const work = (async (): Promise<boolean> => {
            try {
                const id = await this.getOverflowStream().appendIfBelowCap(
                    {entry: JSON.stringify(entry)},
                    {
                        cap: tuning.audit.overflowMaxlen,
                        ttlMs: tuning.audit.overflowTtlMs,
                        rateCheck: tuning.redis.rateLimitEnabled
                            ? () =>
                                  rateLimiter.consume(
                                      `xadd:${tuning.audit.overflowStreamKey}`,
                                      tuning.redis.rateLimitCapacity,
                                      tuning.redis.rateLimitRefillPerSec
                                  )
                            : undefined,
                        rateLabel: 'audit-overflow'
                    }
                );
                if (id !== null) {
                    incrementCounter(AUDIT_METRIC.overflowSpilled);
                    await this.observeSaturation(this.getOverflowStream());
                    return true;
                }
                const atCapacity =
                    (await this.getOverflowStream().length()) >=
                    tuning.audit.overflowMaxlen;
                if (atCapacity) {
                    incrementCounter(
                        AUDIT_METRIC.overflowCapacityRejectedTotal
                    );
                }
                await this.observeSaturation(this.getOverflowStream());
                throw new Error(
                    atCapacity
                        ? `audit overflow stream at capacity (${tuning.audit.overflowMaxlen})`
                        : 'audit overflow stream append was rate-limited'
                );
            } catch (err) {
                // Stream itself is down — last-resort loud log.
                incrementCounter(AUDIT_METRIC.overflowSpillErrors);
                if (isRedisWriteBackpressureError(err)) return false;
                this.logger.error('audit spill failed', {err});
                return false;
            }
        })();
        this.inFlight.add(work);
        work.finally(() => this.inFlight.delete(work));
        return work;
    }

    // Awaited at shutdown so fire-and-forget spillers don't lose entries when
    // Redis disconnects. Bounded by Promise.allSettled (errors already handled).
    public async awaitInflightSpills(): Promise<void> {
        if (this.inFlight.size === 0) return;
        await Promise.allSettled([...this.inFlight]);
    }

    public getOverflowStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream(
                'audit',
                tuning.audit.overflowStreamKey
            );
        }
        return this.stream;
    }

    public drainStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'audit',
                tuning.audit.overflowStreamKey
            );
        }
        return this.drainerStream;
    }

    public resetSaturationStateForTests(): void {
        this.lastSaturationCheckMs = 0;
    }

    public resetForTests(): void {
        this.stream = undefined;
        this.drainerStream = undefined;
    }

    // Accepted audit entries are never trimmed. At the configured capacity, a new
    // spill is rejected loudly while every older accepted entry remains intact.
    private async observeSaturation(s: RedisStream): Promise<void> {
        const interval = tuning.audit.overflowSaturationCheckMs;
        if (interval <= 0) return;
        const now = Date.now();
        if (now - this.lastSaturationCheckMs < interval) return;
        this.lastSaturationCheckMs = now;
        // Self-contained: a probe failure must not be miscounted as a spill error
        // by the caller's catch (the spill already succeeded).
        let depth: number;
        try {
            depth = await s.length();
        } catch (err) {
            this.logger.debug('audit overflow saturation probe failed', {err});
            return;
        }
        if (depth < tuning.audit.overflowMaxlen) return;
        incrementCounter(AUDIT_METRIC.overflowSaturated);
        this.logger.warn(
            'audit overflow DLQ saturated depth=%d cap=%d — new spills are ' +
                'rejected without trimming accepted audit entries; restore ' +
                'Postgres throughput',
            depth,
            tuning.audit.overflowMaxlen
        );
    }
}
