// Drains the status stream into Postgres via the shared stream-drainer
// harness. The writer is injected so this module stays free of schema details.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {
    type ProcessStream,
    type StreamDrain,
    StreamDrainer
} from '../../../../../platform/redis/services/redisStreamDrainer.service';
import {getInstanceId} from '../../../../../platform/redis/utils/redisInstanceId.util';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {type CoalescedBatch, coalesceStatusBatches} from './batchCoalescer';
import {StatusStream} from './StatusStream';

import type {StreamEntry} from '../../../../../platform/redis/RedisStream';
import type {
    StatusBatch,
    StatusSourceDevice
} from '../../../public/types/devices.batchCoalescer.types';

const GROUP = 'status-drainer';
const LEADER_NAME = 'status-drainer';
const CONSUMER = `d-${getInstanceId()}`;

export interface StatusBatchContext {
    sourceDevices: readonly StatusSourceDevice[];
    legacySourceMetadata: boolean;
    rowBatchIds: readonly string[];
}

export type StatusBatchWriter = (
    batch: StatusBatch,
    context: StatusBatchContext
) => Promise<void>;

// Kept for the existing tests that drive processBatch with a fake stream.
export type ProcessBatchStream = ProcessStream;

/** The status stream drain, as the app boot starts and stops it. */
export interface StatusStreamDrain {
    startStatusDrainer(writer: StatusBatchWriter): void;
    stopStatusDrainer(): Promise<void>;
    processBatch(
        stream: ProcessBatchStream,
        entries: StreamEntry[],
        writer: StatusBatchWriter
    ): Promise<void>;
}

/** Owns the running status stream drainer. */
@Injectable()
export class StatusDrainer implements StatusStreamDrain {
    private readonly logger = getLogger('status-drainer');
    private active: StreamDrain | undefined;

    public constructor(
        private readonly statusStream: StatusStream,
        private readonly streamDrainer: StreamDrainer,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public startStatusDrainer(writer: StatusBatchWriter): void {
        if (this.active) return;
        this.active = this.makeDrainer(writer);
        this.active.start();
    }

    public async stopStatusDrainer(): Promise<void> {
        await this.active?.stop();
        this.active = undefined;
    }

    // Test seam — drive processBatch directly with a writer.
    public processBatch(
        stream: ProcessBatchStream,
        entries: StreamEntry[],
        writer: StatusBatchWriter
    ): Promise<void> {
        return this.makeDrainer(writer).processBatch(stream, entries);
    }

    private makeDrainer(writer: StatusBatchWriter): StreamDrain {
        return this.streamDrainer.createStreamDrainer<CoalescedBatch>({
            name: 'status-stream',
            group: GROUP,
            leaderName: LEADER_NAME,
            consumer: CONSUMER,
            getStream: () => this.statusStream.getStatusDrainerStream(),
            coalesce: (entries) =>
                coalesceStatusBatches(
                    entries,
                    tuning.status.drainerMaxRowsPerCall
                ),
            sourceIdsOf: (b) => b.sourceIds,
            deleteAcked: true,
            deletedCounter: 'status_stream_entries_deleted_total',
            writeBatch: async (b) => {
                await writer(b.batch, {
                    sourceDevices: b.sourceDevices,
                    legacySourceMetadata: b.legacySourceMetadata,
                    rowBatchIds: b.rowBatchIds
                });
                this.observabilityRecorder.incrementCounter(
                    'status_stream_rows_drained_total',
                    b.batch.p_ts.length
                );
            },
            counters: {
                poison: 'status_overflow_poison',
                poisonDropped: 'status_overflow_poison_dropped',
                drained: 'status_overflow_drained',
                drainErrors: 'status_overflow_drain_errors',
                ackErrors: 'status_overflow_ack_errors',
                reclaimed: 'status_overflow_reclaimed',
                cycleErrors: 'status_overflow_cycle_errors'
            },
            drainTuning: {
                batchSize: tuning.status.drainerBatchSize,
                batchWindowMs: tuning.status.drainerBatchWindowMs,
                blockMs: tuning.status.drainerBlockMs,
                retryMs: tuning.status.drainerRetryMs,
                poisonDeliveries: tuning.status.drainerPoisonDeliveries
            },
            redisTuning: {
                leaderRenewMs: tuning.redis.leaderRenewMs,
                leaderLeaseMs: tuning.redis.leaderLeaseMs
            },
            logger: this.logger
        });
    }
}
