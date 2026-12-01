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
import {
    DEVICE_EVENT_KINDS,
    DEVICE_EVENT_SOURCES
} from '../../../../../types/api/deviceevents';
import {isDeviceFence} from '../ports/deviceFence.slot';
import {
    DEVICE_EVENT_STREAM_SCHEMA,
    DeviceEventStream
} from './DeviceEventStream';
import {
    type DeviceEventBatchRow,
    type DeviceEventEntry,
    entryToBatchRow
} from './deviceEventRow';

import type {StreamEntry} from '../../../../../platform/redis/RedisStream';
import type {DeviceEventWriteResult} from './writeDeviceEventRow';

const GROUP = 'device-event-drainer';
const LEADER_NAME = 'device-event-drainer';
const CONSUMER = `d-${getInstanceId()}`;

export interface CoalescedDeviceEventBatch {
    rows: DeviceEventBatchRow[];
    sourceIds: string[];
}

export type DeviceEventBatchWriter = (
    rows: DeviceEventBatchRow[]
) => Promise<DeviceEventWriteResult>;

export type ProcessBatchStream = ProcessStream;

function parseEntry(entry: StreamEntry): DeviceEventBatchRow[] | null {
    if (entry.fields.schema !== DEVICE_EVENT_STREAM_SCHEMA) return null;
    if (!entry.fields.entries) return null;
    const parsed = JSON.parse(entry.fields.entries);
    if (!Array.isArray(parsed)) return null;
    if (parsed.length === 0) return null;
    const rows: DeviceEventBatchRow[] = [];
    for (const item of parsed) {
        if (!isDeviceEventEntry(item)) return null;
        rows.push(entryToBatchRow(item));
    }
    return rows;
}

const KNOWN_KINDS: ReadonlySet<string> = new Set(DEVICE_EVENT_KINDS);
const KNOWN_SOURCES: ReadonlySet<string> = new Set(DEVICE_EVENT_SOURCES);

function isDeviceEventEntry(value: unknown): value is DeviceEventEntry {
    if (typeof value !== 'object' || value === null) return false;
    const row = value as Partial<DeviceEventEntry>;
    return (
        typeof row.deviceId === 'number' &&
        Number.isInteger(row.deviceId) &&
        typeof row.shellyId === 'string' &&
        typeof row.component === 'string' &&
        typeof row.field === 'string' &&
        (row.ts === undefined || typeof row.ts === 'string') &&
        (row.organizationId === undefined ||
            typeof row.organizationId === 'string') &&
        typeof row.kind === 'string' &&
        KNOWN_KINDS.has(row.kind) &&
        typeof row.source === 'string' &&
        KNOWN_SOURCES.has(row.source) &&
        (row.fence === undefined || isDeviceFence(row.fence))
    );
}

export function coalesceDeviceEvents(
    entries: StreamEntry[],
    maxRows = Number.POSITIVE_INFINITY
): {
    batches: CoalescedDeviceEventBatch[];
    poisonIds: string[];
} {
    const batches: CoalescedDeviceEventBatch[] = [];
    let rows: DeviceEventBatchRow[] = [];
    let sourceIds: string[] = [];
    const poisonIds: string[] = [];

    for (const entry of entries) {
        let parsed: DeviceEventBatchRow[] | null;
        try {
            parsed = parseEntry(entry);
        } catch {
            parsed = null;
        }
        if (!parsed) {
            poisonIds.push(entry.id);
            continue;
        }
        if (rows.length > 0 && rows.length + parsed.length > maxRows) {
            batches.push({rows, sourceIds});
            rows = [];
            sourceIds = [];
        }
        rows.push(...parsed);
        sourceIds.push(entry.id);
    }

    if (rows.length > 0) batches.push({rows, sourceIds});
    return {batches, poisonIds};
}

/** The device event stream drain, as the app boot starts it. */
export interface DeviceEventStreamDrain {
    start(writer: DeviceEventBatchWriter): void;
    stop(): Promise<void>;
    processBatch(
        stream: ProcessBatchStream,
        entries: StreamEntry[],
        writer: DeviceEventBatchWriter
    ): Promise<void>;
}

/** Owns the running device event stream drainer. */
@Injectable()
export class DeviceEventDrainer implements DeviceEventStreamDrain {
    private readonly logger = getLogger('device-event-drainer');
    private active: StreamDrain | undefined;

    public constructor(
        private readonly deviceEventStream: DeviceEventStream,
        private readonly streamDrainer: StreamDrainer,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public start(writer: DeviceEventBatchWriter): void {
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
        writer: DeviceEventBatchWriter
    ): Promise<void> {
        return this.makeDrainer(writer).processBatch(stream, entries);
    }

    private makeDrainer(writer: DeviceEventBatchWriter): StreamDrain {
        return this.streamDrainer.createStreamDrainer<CoalescedDeviceEventBatch>(
            {
                name: 'device-event-stream',
                group: GROUP,
                leaderName: LEADER_NAME,
                consumer: CONSUMER,
                getStream: () =>
                    this.deviceEventStream.getDeviceEventDrainerStream(),
                coalesce: (entries) =>
                    coalesceDeviceEvents(
                        entries,
                        tuning.deviceEvents.drainerMaxRowsPerCall
                    ),
                sourceIdsOf: (batch) => batch.sourceIds,
                deleteAcked: true,
                deletedCounter: 'device_event_stream_entries_deleted_total',
                writeBatch: async (batch) => {
                    const {skipped} = await writer(batch.rows);
                    if (skipped === 0) return;
                    // The device was deleted after these events were queued.
                    this.observabilityRecorder.incrementCounter(
                        'device_event_rows_skipped_deleted_device_total',
                        skipped
                    );
                    this.logger.warn(
                        'device-event-stream skipped %d rows of deleted devices',
                        skipped
                    );
                },
                counters: {
                    poison: 'device_event_stream_poison',
                    poisonDropped: 'device_event_stream_poison_dropped',
                    drained: 'device_event_stream_drained',
                    drainErrors: 'device_event_stream_drain_errors',
                    ackErrors: 'device_event_stream_ack_errors',
                    reclaimed: 'device_event_stream_reclaimed',
                    cycleErrors: 'device_event_stream_cycle_errors'
                },
                drainTuning: {
                    batchSize: tuning.deviceEvents.drainerBatchSize,
                    batchWindowMs: tuning.deviceEvents.drainerBatchWindowMs,
                    blockMs: tuning.deviceEvents.drainerBlockMs,
                    retryMs: tuning.deviceEvents.drainerRetryMs,
                    poisonDeliveries:
                        tuning.deviceEvents.drainerPoisonDeliveries
                },
                redisTuning: {
                    leaderRenewMs: tuning.redis.leaderRenewMs,
                    leaderLeaseMs: tuning.redis.leaderLeaseMs
                },
                logger: this.logger
            }
        );
    }
}
