// Correctness rests on the idempotent sink: a minute is stored once

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {runAsDbWorkload} from '@platform/database/services/databaseDbWorkPriority.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    type ProcessStream,
    type StreamDrain,
    StreamDrainer
} from '@platform/redis/services/redisStreamDrainer.service';
import {getInstanceId} from '@platform/redis/utils/redisInstanceId.util';
import {getLogger} from '@platform/shared/services/logging/logger';

import {addRejectedBlock} from '../../../adapters/repositories/emSyncRejectedRepository';
import {METRIC} from '../../types/energyMetrics.types';
import {
    splitAtomicBatchByCursor,
    splitAtomicBatchByKey
} from '../../utils/energyEmSyncCoalescer.util';
import {sqlstateOf} from '../../utils/energyEmSyncDrainer.util';
import {EmSyncCoalescer, emSyncRecordKeysetIds} from './emSyncCoalescer';
import {EmSyncStream} from './emSyncStream';

import type {StreamEntry} from '@platform/redis/RedisStream';
import type {EmSyncAtomicWriteBatch} from '../../types/energyEmSyncCoalescer.types';
import type {EmSyncBatchWriter} from '../../types/energyEmSyncDrainer.types';

const GROUP = 'em-sync-drainer';
const LEADER_NAME = 'em-sync-drainer';
const CONSUMER = `d-${getInstanceId()}`;

const BATCH_SIZE = tuning.energy.emSyncDrainerBatchSize;
const BLOCK_MS = tuning.energy.emSyncDrainerBlockMs;
const RETRY_MS = tuning.energy.emSyncDrainerRetryMs;
const MAX_ROWS_PER_CALL = tuning.energy.emSyncDrainerMaxRows;
const POISON_DELIVERIES = tuning.energy.emSyncDrainerPoisonDeliveries;

type EmSyncKeysetReader = (
    ids: readonly string[]
) => Promise<Map<string, string[]>>;

/** The em-sync buffer drain, as the app boot starts and stops it. */
interface EmSyncStreamDrain {
    start(writer: EmSyncBatchWriter): void;
    stop(): Promise<void>;
    processBatch(
        stream: ProcessStream,
        entries: StreamEntry[],
        writer: EmSyncBatchWriter,
        readKeysets?: EmSyncKeysetReader
    ): Promise<void>;
}

/** Owns the running em-sync buffer drainer and its stream health timer. */
@Injectable()
export class EmSyncDrainer implements EmSyncStreamDrain {
    private static readonly HEALTH_INTERVAL_MS =
        tuning.energy.emSyncHealthIntervalMs;

    private readonly logger = getLogger('em-sync-drainer');
    private active: StreamDrain | undefined;
    private healthTimer: NodeJS.Timeout | undefined;

    public constructor(
        private readonly emSyncStream: EmSyncStream,
        private readonly coalescer: EmSyncCoalescer,
        private readonly streamDrainer: StreamDrainer,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(writer: EmSyncBatchWriter): void {
        if (this.active) return;
        this.active = this.makeDrainer(writer);
        this.active.start();
        if (!this.healthTimer && EmSyncDrainer.HEALTH_INTERVAL_MS > 0) {
            this.healthTimer = setInterval(() => {
                void this.emSyncStream.observeEmSyncStreamHealth(GROUP, 0);
            }, EmSyncDrainer.HEALTH_INTERVAL_MS);
            this.healthTimer.unref?.();
        }
    }

    public async stop(): Promise<void> {
        await this.active?.stop();
        this.active = undefined;
        if (this.healthTimer) clearInterval(this.healthTimer);
        this.healthTimer = undefined;
    }

    // Test seam — drive processBatch directly with a writer.
    public processBatch(
        stream: ProcessStream,
        entries: StreamEntry[],
        writer: EmSyncBatchWriter,
        readKeysets?: EmSyncKeysetReader
    ): Promise<void> {
        return this.makeDrainer(writer, readKeysets).processBatch(
            stream,
            entries
        );
    }

    // Any failure turning gaps into rows keeps the batch pending
    private async keepRejectedBatch(
        batch: EmSyncAtomicWriteBatch,
        error: unknown
    ): Promise<void> {
        const message = error instanceof Error ? error.message : String(error);
        for (const block of splitAtomicBatchByCursor(batch)) {
            const id = await addRejectedBlock({
                block,
                sqlstate: sqlstateOf(error),
                message
            });
            this.observabilityRecorder.incrementCounter(
                METRIC.emSyncBlocksRejected
            );
            this.logger.error(
                'em-sync block rejected id=%d device=%d channel=%d rows=%d: %s',
                id,
                block.cursor.device,
                block.cursor.channel,
                block.rows.p_ts.length,
                message
            );
        }
    }

    private async writeMeasured(
        writer: EmSyncBatchWriter,
        batch: EmSyncAtomicWriteBatch
    ): Promise<void> {
        const started = Date.now();
        await writer(batch);
        const elapsedMs = Date.now() - started;
        const rows = batch.rows.p_device.length;
        this.observabilityRecorder.incrementCounter(
            METRIC.emSyncBufferRowsWritten,
            rows
        );
        this.observabilityRecorder.setGauge(METRIC.emSyncLastWriteRows, rows);
        this.observabilityRecorder.setGauge(
            METRIC.emSyncLastWriteMs,
            elapsedMs
        );
        this.observabilityRecorder.setGauge(
            METRIC.emSyncLastWriteRowsPerSec,
            elapsedMs > 0 ? (rows * 1000) / elapsedMs : rows
        );
        this.observabilityRecorder.setGauge(
            METRIC.emSyncLastSuccessTimestampSeconds,
            Math.floor(Date.now() / 1000)
        );
        this.logger.debug(
            'em-sync wrote rows=%d sourceEntries=%d cursors=%d keys=%d ms=%d',
            rows,
            batch.sourceIds.length,
            batch.cursors.length,
            batch.orderingKeys.length,
            elapsedMs
        );
    }

    private makeDrainer(
        writer: EmSyncBatchWriter,
        readKeysets: EmSyncKeysetReader = (ids) =>
            this.emSyncStream.readEmSyncKeysets(ids)
    ): StreamDrain {
        return this.streamDrainer.createStreamDrainer<EmSyncAtomicWriteBatch>({
            name: 'em-sync-buffer',
            group: GROUP,
            leaderName: LEADER_NAME,
            consumer: CONSUMER,
            getStream: () => this.emSyncStream.getEmSyncDrainerStream(),
            coalesce: async (entries) =>
                this.coalescer.coalesceEmSyncAtomicBatches(
                    entries,
                    MAX_ROWS_PER_CALL,
                    await readKeysets(emSyncRecordKeysetIds(entries))
                ),
            sourceIdsOf: (b) => b.sourceIds,
            orderingKeysOf: (b) => b.orderingKeys,
            // A meter whose own write keeps failing must not hold back the others.
            splitByKey: splitAtomicBatchByKey,
            // Loss-intolerant: a rejected row stays pending, or a later cursor would hide the gap
            dropFailedBatches: false,
            // Pushed meter records are capped on the shared pool (FM_DB_EMSYNC_MAX_CONNECTIONS).
            quarantine: (batch, error) =>
                runAsDbWorkload('em-sync', () =>
                    this.keepRejectedBatch(batch, error)
                ),
            // One-group work queue: reclaim only after the write and cursor update succeed atomically
            deleteAcked: true,
            deletedCounter: 'em_sync_buffer_entries_deleted_total',
            writeBatch: (batch) =>
                runAsDbWorkload('em-sync', () =>
                    this.writeMeasured(writer, batch)
                ),
            counters: {
                poison: 'em_sync_buffer_poison',
                poisonDropped: 'em_sync_buffer_poison_dropped',
                drained: 'em_sync_buffer_drained',
                drainErrors: 'em_sync_buffer_drain_errors',
                ackErrors: 'em_sync_buffer_ack_errors',
                reclaimed: 'em_sync_buffer_reclaimed',
                cycleErrors: 'em_sync_buffer_cycle_errors'
            },
            drainTuning: {
                batchSize: BATCH_SIZE,
                blockMs: BLOCK_MS,
                retryMs: RETRY_MS,
                poisonDeliveries: POISON_DELIVERIES,
                // Different meters write at once, one per em-sync connection; one meter stays in order.
                writeConcurrency: tuning.db.workloadCaps['em-sync'],
                prefetch: true
            },
            redisTuning: {
                leaderRenewMs: tuning.redis.leaderRenewMs,
                leaderLeaseMs: tuning.redis.leaderLeaseMs
            },
            logger: this.logger
        });
    }
}
