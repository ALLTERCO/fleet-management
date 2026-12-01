// Drains the audit overflow stream into Postgres. Leader-elected: only one
// FM instance writes to PG at a time, others stand by.
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {incrementCounter} from '@platform/observability/Observability';
import {
    type RedisStream,
    recoverMissingGroup,
    type StreamEntry
} from '@platform/redis/RedisStream';
import {ensureGroupReady} from '@platform/redis/services/redisEnsureGroupReady.service';
import {LeaderGate} from '@platform/redis/services/redisLeaderGate.service';
import {runDrainCycle} from '@platform/redis/services/redisRunDrainCycle.service';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import {sleep} from '@platform/shared/services/sleep';

import {
    AuditDrainBatchService,
    GROUP
} from '../services/auditDrainBatch.service';
import {AuditOverflowService} from '../services/auditOverflow.service';
import {AUDIT_METRIC} from '../types/auditMetrics.types';

import type {AuditOverflowDrain} from '../types/audit.interfaces';

// Per-instance, so autoclaim never self-reassigns under multi-consumer.
const CONSUMER = `d-${getInstanceId()}`;
const LEADER_NAME = 'audit-drainer';

/** The leader-elected overflow drainer. */
@Injectable()
export class AuditDrainerWorker implements AuditOverflowDrain {
    private readonly logger = getLogger('audit-drainer');
    private stopped = false;
    private done: Promise<void> | undefined;
    private leading = false;

    public constructor(
        private readonly overflow: AuditOverflowService,
        private readonly drainBatch: AuditDrainBatchService,
        private readonly leaderGate: LeaderGate
    ) {}

    public start(): void {
        if (this.done) return;
        this.stopped = false;
        const stream = this.overflow.drainStream();
        this.leading = true;
        this.done = this.run(stream);
    }

    public async stop(): Promise<void> {
        this.stopped = true;
        if (this.done) await bestEffort('audit-drainer.shutdown', this.done);
        if (this.leading) await this.leaderGate.stopLeaderGate(LEADER_NAME);
        this.leading = false;
        this.done = undefined;
    }

    public isRunning(): boolean {
        return this.done !== undefined;
    }

    private async run(stream: RedisStream): Promise<void> {
        let lastReclaimMs = 0;
        // Await initial acquire so the first read iteration sees the lease state.
        await this.leaderGate.startLeaderGate(LEADER_NAME);
        await ensureGroupReady({
            source: 'audit-overflow',
            retryMs: tuning.audit.drainerRetryMs,
            isStopped: () => this.stopped,
            ensure: () => stream.ensureGroup(GROUP, '0')
        });
        while (!this.stopped) {
            // Only the leader drains — other instances stand by.
            if (!this.leaderGate.isLeader(LEADER_NAME)) {
                await sleep(tuning.redis.leaderRenewMs);
                continue;
            }
            // Periodic PEL reclaim: rows whose previous owner crashed mid-ack
            // are reassigned and re-processed. Idle threshold = 2 × lease so
            // we never compete with a still-live owner.
            const nowMs = Date.now();
            if (nowMs - lastReclaimMs > tuning.redis.leaderLeaseMs) {
                lastReclaimMs = nowMs;
                await this.reclaim(stream);
            }
            const entries = await this.read(stream);
            if (entries.length === 0) continue;
            await runDrainCycle(
                () => this.drainBatch.processBatch(stream, entries),
                {
                    name: 'audit',
                    logger: this.logger,
                    retryMs: tuning.audit.drainerRetryMs,
                    cycleErrorsCounter: 'audit_overflow_cycle_errors'
                }
            );
        }
    }

    private async reclaim(stream: RedisStream): Promise<void> {
        try {
            const reclaimed = await stream.autoclaim(
                GROUP,
                CONSUMER,
                tuning.redis.leaderLeaseMs * 2,
                tuning.audit.drainerBatchSize
            );
            if (reclaimed.length > 0) {
                incrementCounter(AUDIT_METRIC.overflowReclaimed);
                await this.drainBatch.processBatch(stream, reclaimed);
            }
        } catch (err) {
            this.logger.warn('autoclaim cycle failed', {err});
        }
    }

    // No entries after a failed read, so the loop goes round again.
    private async read(stream: RedisStream): Promise<StreamEntry[]> {
        try {
            return await stream.readGroup({
                group: GROUP,
                consumer: CONSUMER,
                count: tuning.audit.drainerBatchSize,
                blockMs: tuning.audit.drainerBlockMs
            });
        } catch (err) {
            // Overflow stream expired while idle — recreate the group.
            const healed = await recoverMissingGroup(err, {
                source: 'audit-overflow',
                recreate: () => stream.ensureGroup(GROUP, '0')
            });
            if (healed) return [];
            this.logger.warn('readGroup failed', {err});
            await sleep(tuning.audit.drainerRetryMs);
            return [];
        }
    }
}
