// Durable Redis overflow for em_stats rows while PostgreSQL fails; drained once it is back

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod} from '@platform/database/PostgresProvider';
import {runAsDbWorkload} from '@platform/database/services/databaseDbWorkPriority.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    type ProcessStream,
    type StreamDrain,
    StreamDrainer
} from '@platform/redis/services/redisStreamDrainer.service';
import {blockingStream, commandStream} from '@platform/redis/streamClients';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';
import {getLogger} from '@platform/shared/services/logging/logger';

import {METRIC} from '../types/energyMetrics.types';
import {
    isEmStatsBatch,
    sliceBatch
} from '../utils/energyEmStatsOverflowDrainer.util';
import {EnergyRollup} from './energyRollup';

import type {RedisStream, StreamEntry} from '@platform/redis/RedisStream';
import type {EmStatsBatch} from '../types/energyEmStatsQueue.types';

const GROUP = 'em-stats-overflow-drainer';
const LEADER_NAME = 'em-stats-overflow-drainer';

// One stream entry per DB-sized chunk, so a drained entry is one write.
export function chunkEmStatsBatch(
    batch: EmStatsBatch,
    maxRows = tuning.energy.emSyncDrainerMaxRows
): EmStatsBatch[] {
    const chunks: EmStatsBatch[] = [];
    for (let start = 0; start < batch.p_ts.length; start += maxRows) {
        chunks.push(sliceBatch(batch, start, start + maxRows));
    }
    return chunks;
}

type EmStatsOverflowWriter = (batch: EmStatsBatch) => Promise<void>;

/** What the app boot and tests use of the em-stats overflow drainer. */
interface EmStatsOverflowDrain {
    start(): void;
    stop(): Promise<void>;
    spillEmStatsBatch(batch: EmStatsBatch): Promise<void>;
    processOverflowBatch(
        target: ProcessStream,
        entries: StreamEntry[],
        writer?: EmStatsOverflowWriter
    ): Promise<void>;
}

/** Drains the overflow stream back into PostgreSQL once it accepts writes again. */
@Injectable()
export class EmStatsOverflowDrainer implements EmStatsOverflowDrain {
    private static readonly CONSUMER = `em-stats-overflow-${getInstanceId()}`;

    private readonly logger = getLogger('em-stats-overflow');
    private stream: RedisStream | undefined;
    private drainerStream: RedisStream | undefined;
    private active: StreamDrain | undefined;
    private readonly defaultWriter: EmStatsOverflowWriter = (batch) =>
        runAsDbWorkload('energy', () =>
            this.energyRollup.appendEmStats(batch, {callDb: callMethod})
        );

    public constructor(
        private readonly energyRollup: EnergyRollup,
        private readonly streamDrainer: StreamDrainer,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    // Throws when any chunk is refused, so the flusher keeps the batch in memory.
    public async spillEmStatsBatch(batch: EmStatsBatch): Promise<void> {
        const cap = tuning.energy.emStatsOverflowMaxlen;
        for (const chunk of chunkEmStatsBatch(batch)) {
            const id = await this.getStream().appendIfBelowCap(
                {batch: JSON.stringify(chunk)},
                {cap, ttlMs: 0, rateLabel: 'em-stats-overflow'}
            );
            if (id === null) {
                this.observabilityRecorder.incrementCounter(
                    METRIC.emStatsOverflowSpillErrors
                );
                throw new Error(
                    `em_stats overflow stream at capacity (${cap})`
                );
            }
            this.observabilityRecorder.incrementCounter(
                METRIC.emStatsOverflowSpilled
            );
        }
        this.logger.warn(
            'moved %d live energy rows to the overflow stream',
            batch.p_ts.length
        );
    }

    public processOverflowBatch(
        target: ProcessStream,
        entries: StreamEntry[],
        writer: EmStatsOverflowWriter = this.defaultWriter
    ): Promise<void> {
        return this.makeDrainer(writer).processBatch(target, entries);
    }

    public start(): void {
        if (this.active) return;
        this.active = this.makeDrainer(this.defaultWriter);
        this.active.start();
    }

    public async stop(): Promise<void> {
        await this.active?.stop();
        this.active = undefined;
    }

    private getStream(): RedisStream {
        if (!this.stream) {
            this.stream = commandStream(
                'em-sync',
                tuning.energy.emStatsOverflowStreamKey
            );
        }
        return this.stream;
    }

    private getDrainerStream(): RedisStream {
        if (!this.drainerStream) {
            this.drainerStream = blockingStream(
                'em-sync',
                tuning.energy.emStatsOverflowStreamKey
            );
        }
        return this.drainerStream;
    }

    private makeDrainer(writer: EmStatsOverflowWriter): StreamDrain {
        return this.streamDrainer.createStreamDrainer<
            EmStatsBatch & {sourceId: string}
        >({
            name: 'em-stats-overflow',
            group: GROUP,
            leaderName: LEADER_NAME,
            consumer: EmStatsOverflowDrainer.CONSUMER,
            getStream: () => this.getDrainerStream(),
            coalesce: EmStatsOverflowDrainer.coalesce,
            sourceIdsOf: (b) => [b.sourceId],
            // Live rows are loss-intolerant while PostgreSQL is merely down.
            dropFailedBatches: false,
            deleteAcked: true,
            deletedCounter: 'em_stats_overflow_entries_deleted_total',
            writeBatch: ({sourceId: _sourceId, ...batch}) => writer(batch),
            counters: {
                poison: 'em_stats_overflow_poison',
                poisonDropped: 'em_stats_overflow_poison_dropped',
                drained: 'em_stats_overflow_drained',
                drainErrors: 'em_stats_overflow_drain_errors',
                ackErrors: 'em_stats_overflow_ack_errors',
                reclaimed: 'em_stats_overflow_reclaimed',
                cycleErrors: 'em_stats_overflow_cycle_errors'
            },
            drainTuning: {
                batchSize: tuning.energy.emSyncDrainerBatchSize,
                blockMs: tuning.energy.emSyncDrainerBlockMs,
                retryMs: tuning.energy.emSyncDrainerRetryMs,
                poisonDeliveries: tuning.energy.emSyncDrainerPoisonDeliveries
            },
            redisTuning: {
                leaderRenewMs: tuning.redis.leaderRenewMs,
                leaderLeaseMs: tuning.redis.leaderLeaseMs
            },
            logger: this.logger
        });
    }

    private static coalesce(entries: StreamEntry[]): {
        batches: Array<EmStatsBatch & {sourceId: string}>;
        poisonIds: string[];
    } {
        const batches: Array<EmStatsBatch & {sourceId: string}> = [];
        const poisonIds: string[] = [];
        for (const entry of entries) {
            try {
                const parsed: unknown = JSON.parse(entry.fields.batch ?? '');
                if (!isEmStatsBatch(parsed)) throw new Error('not a batch');
                batches.push({...parsed, sourceId: entry.id});
            } catch {
                poisonIds.push(entry.id);
            }
        }
        return {batches, poisonIds};
    }
}
