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
import {isDeviceFence} from '../ports/deviceFence.slot';
import {
    DEVICE_SNAPSHOT_SCHEMA,
    getDeviceSnapshotDrainerStream
} from './SnapshotStream';

import type {StreamEntry} from '../../../../../platform/redis/RedisStream';
import type {ShellyDeviceExternal} from '../../../../../platform/rpc/types';
import type {DeviceFence} from '../../../public/types/devices.fence.types';

const GROUP = 'device-snapshot-drainer';
const LEADER_NAME = 'device-snapshot-drainer';
const CONSUMER = `d-${getInstanceId()}`;

export interface DeviceSnapshotWriteRow {
    externalId: string;
    organizationId?: string;
    jdoc: ShellyDeviceExternal;
    fence?: DeviceFence;
}

export interface CoalescedDeviceSnapshotBatch {
    rows: DeviceSnapshotWriteRow[];
    sourceIds: string[];
}

export type DeviceSnapshotBatchWriter = (
    rows: DeviceSnapshotWriteRow[]
) => Promise<void>;

export type ProcessBatchStream = ProcessStream;

function parseEntry(entry: StreamEntry): DeviceSnapshotWriteRow | null {
    if (entry.fields.schema !== DEVICE_SNAPSHOT_SCHEMA) return null;
    if (!entry.fields.externalId || !entry.fields.jdoc) return null;
    const parsed = JSON.parse(entry.fields.jdoc);
    if (!parsed || typeof parsed !== 'object') return null;
    const fence: unknown = entry.fields.fence
        ? JSON.parse(entry.fields.fence)
        : undefined;
    const row = {
        externalId: entry.fields.externalId,
        organizationId: entry.fields.organizationId,
        jdoc: parsed as ShellyDeviceExternal
    };
    if (fence === undefined) return row;
    return isDeviceFence(fence) ? {...row, fence} : null;
}

export function coalesceDeviceSnapshots(entries: StreamEntry[]): {
    batches: CoalescedDeviceSnapshotBatch[];
    poisonIds: string[];
} {
    const byExternalId = new Map<string, DeviceSnapshotWriteRow>();
    const sourceIds: string[] = [];
    const poisonIds: string[] = [];

    for (const entry of entries) {
        let row: DeviceSnapshotWriteRow | null;
        try {
            row = parseEntry(entry);
        } catch {
            row = null;
        }
        if (!row) {
            poisonIds.push(entry.id);
            continue;
        }
        byExternalId.set(`${row.organizationId ?? ''}:${row.externalId}`, row);
        sourceIds.push(entry.id);
    }

    if (byExternalId.size === 0) return {batches: [], poisonIds};
    const rows = [...byExternalId.values()];
    return {batches: [{rows, sourceIds}], poisonIds};
}

/** The device snapshot stream drain, as the app boot starts it. */
export interface DeviceSnapshotStreamDrain {
    start(writer: DeviceSnapshotBatchWriter): void;
    stop(): Promise<void>;
    processBatch(
        stream: ProcessBatchStream,
        entries: StreamEntry[],
        writer: DeviceSnapshotBatchWriter
    ): Promise<void>;
}

/** Owns the running device snapshot stream drainer. */
@Injectable()
export class SnapshotDrainer implements DeviceSnapshotStreamDrain {
    private readonly logger = getLogger('device-snapshot-drainer');
    private active: StreamDrain | undefined;

    public constructor(
        private readonly streamDrainer: StreamDrainer,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(writer: DeviceSnapshotBatchWriter): void {
        if (this.active) return;
        this.active = this.makeDrainer(writer);
        this.active.start();
    }

    public async stop(): Promise<void> {
        await this.active?.stop();
        this.active = undefined;
    }

    public processBatch(
        stream: ProcessBatchStream,
        entries: StreamEntry[],
        writer: DeviceSnapshotBatchWriter
    ): Promise<void> {
        return this.makeDrainer(writer).processBatch(stream, entries);
    }

    private makeDrainer(writer: DeviceSnapshotBatchWriter): StreamDrain {
        return this.streamDrainer.createStreamDrainer({
            name: 'device-snapshot-stream',
            group: GROUP,
            leaderName: LEADER_NAME,
            consumer: CONSUMER,
            getStream: getDeviceSnapshotDrainerStream,
            coalesce: coalesceDeviceSnapshots,
            sourceIdsOf: (batch) => batch.sourceIds,
            deleteAcked: true,
            deletedCounter: 'device_snapshot_stream_entries_deleted_total',
            writeBatch: async (batch) => {
                await writer(batch.rows);
                this.observabilityRecorder.incrementCounter(
                    'device_snapshot_db_batches_total'
                );
                this.observabilityRecorder.incrementCounter(
                    'device_snapshot_rows_written_total',
                    batch.rows.length
                );
                this.observabilityRecorder.incrementCounter(
                    'device_snapshot_entries_coalesced_total',
                    batch.sourceIds.length - batch.rows.length
                );
            },
            counters: {
                poison: 'device_snapshot_stream_poison',
                poisonDropped: 'device_snapshot_stream_poison_dropped',
                drained: 'device_snapshot_stream_drained',
                drainErrors: 'device_snapshot_stream_drain_errors',
                ackErrors: 'device_snapshot_stream_ack_errors',
                reclaimed: 'device_snapshot_stream_reclaimed',
                cycleErrors: 'device_snapshot_stream_cycle_errors'
            },
            drainTuning: {
                batchSize: tuning.deviceSnapshot.drainerBatchSize,
                batchWindowMs: tuning.deviceSnapshot.drainerBatchWindowMs,
                blockMs: tuning.deviceSnapshot.drainerBlockMs,
                retryMs: tuning.deviceSnapshot.drainerRetryMs,
                poisonDeliveries: tuning.deviceSnapshot.drainerPoisonDeliveries
            },
            redisTuning: {
                leaderRenewMs: tuning.redis.leaderRenewMs,
                leaderLeaseMs: tuning.redis.leaderLeaseMs
            },
            logger: this.logger
        });
    }
}
