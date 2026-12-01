// Durable journal of device-reported changes. The PathChange deltas FM already
// computes on every NotifyStatus (component/field/prev->next) are captured here
// instead of being discarded, then batch-flushed to device.event_log. Mirrors
// AuditLogger: BoundedQueue (drop-oldest, counter) + periodic batch flush.
// Lossless within the hard cap — sized to absorb a 2k-device burst; the device
// timestamp is preserved verbatim.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../platform/config/tuning';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {isRedisWriteBackpressureError} from '../../../../platform/redis/services/redisCommandBackpressure.service';
import {BoundedQueue} from '../../../../platform/shared/boundedQueue';
import {isolatePoisonRows} from '../../../../platform/shared/services/isolatePoisonRows';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {type LiveChange, toLiveChange} from '../utils/deviceEvents/liveChange';
import {DeviceEventStream} from './deviceEvents/DeviceEventStream';
import {
    changesToEntries,
    type DeviceEventEntry,
    entryToBatchRow,
    epochSecToIso
} from './deviceEvents/deviceEventRow';
import {WriteDeviceEventRow} from './deviceEvents/writeDeviceEventRow';
import {getDeviceOrg, notifyAll} from './EventDistributor';
import {deviceFence} from './ports/deviceFence.slot';
import {shouldJournalDeviceEvent} from './ports/journalRule.slot';
import {emSyncPushBatch} from './ports/pushBatch.slot';

import type {PathChange} from '../../../../platform/rpc/types';
import type {DeviceEventSource} from '../../../../types/api/deviceevents';
import type AbstractDevice from './AbstractDevice';

interface QueuedEntry extends DeviceEventEntry {
    _retryCount?: number;
}

function stampEntry(entry: DeviceEventEntry): DeviceEventEntry {
    // Stamp NOW() only when the device gave no timestamp — never overwrite it.
    return entry.ts ? entry : {...entry, ts: new Date().toISOString()};
}

export interface CaptureInput {
    /** Source device — supplies the id, the live-event scope, and the
     *  permission boundary for delivery. */
    device: AbstractDevice;
    /** Device-reported time (Unix epoch seconds). Preserved verbatim. */
    tsEpochSec?: number;
    changes: readonly PathChange[];
    source: DeviceEventSource;
}

export interface ProjectedChangeInput {
    sourceDevice: AbstractDevice;
    deviceId: number;
    shellyId: string;
    organizationId: string;
    tsEpochSec?: number;
    changes: readonly PathChange[];
}

export interface DeviceEventInput {
    device: AbstractDevice;
    /** Component that raised the event, e.g. "input:0". */
    component: string;
    /** Event name, e.g. "single_push" — stored in the field column. */
    event: string;
    /** Optional event payload (Shelly events may carry data). */
    data?: unknown;
    /** Device-reported time (Unix epoch seconds). Preserved verbatim. */
    tsEpochSec?: number;
}

// Live fan-out of the DeviceEvent.Change event. eventData.device scopes
// delivery to subscribers who declared this device and pass the per-device
// access check; subscribers receive the same prev->next deltas we persist.
// Fire-and-forget — the hot path must not await delivery, and notifyAll
// early-returns when no console is watching. One event per message carries all
// of its deltas as an array, so no change is dropped or merged.
function emitDeviceChange(
    device: AbstractDevice,
    entries: DeviceEventEntry[]
): void {
    const shellyId = entries[0]?.shellyId ?? device.shellyID;
    const changes: LiveChange[] = entries.map(toLiveChange);
    void notifyAll(
        {
            method: 'DeviceEvent.Change',
            params: {shellyId, changes}
        },
        shellyId === device.shellyID
            ? {device}
            : {
                  shellyID: shellyId,
                  organizationId: entries[0]?.organizationId
              }
    );
}

/** What DeviceEventLogger offers its takers. */
export interface DeviceEventLoggerContract
    extends Pick<
        DeviceEventLogger,
        | 'startFlushTimer'
        | 'stopFlushTimer'
        | 'captureChanges'
        | 'captureProjectedChanges'
        | 'captureDeviceEvent'
        | 'flush'
    > {}

@Injectable()
export class DeviceEventLogger implements DeviceEventLoggerContract {
    private readonly logger = getLogger('device-events');

    // Lazy so importing the module is side-effect free. tuning is read on first
    // use, not at import time — tests that reload tuning see the updated cap.
    private queueInstance: BoundedQueue<QueuedEntry> | null = null;

    private inFlightFlush: Promise<void> | null = null;

    private readonly pendingStreamAppends = new Set<Promise<void>>();

    // Events close together share one Redis call, sized like the EM push batch.
    private streamBatcher:
        | ((group: {entries: DeviceEventEntry[]}) => Promise<boolean>)
        | undefined;

    private flushTimer: ReturnType<typeof setInterval> | null = null;

    public constructor(
        private readonly deviceEventStream: DeviceEventStream,
        private readonly writeDeviceEventRow: WriteDeviceEventRow,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.observabilityRecorder.registerModule('deviceEvents', {
            stats: () => ({
                queueLength: this.getQueue().size,
                pendingStreamAppends: this.pendingStreamAppends.size,
                redisFirst: tuning.deviceEvents.redisFirst,
                redisShadow: tuning.deviceEvents.redisShadow
            }),
            topology: {
                role: 'transform',
                cluster: 'storage',
                upstreams: ['statusQueue'],
                downstreams: ['dbPool'],
                label: 'Device Event Log',
                description: 'Device-reported change journal',
                route: '/monitoring/device-events'
            }
        });
    }

    private getQueue(): BoundedQueue<QueuedEntry> {
        if (this.queueInstance) return this.queueInstance;
        this.queueInstance = new BoundedQueue<QueuedEntry>({
            maxSize: tuning.deviceEvents.queueHardMax,
            overflow: 'drop-oldest',
            onDrop: () =>
                this.observabilityRecorder.incrementCounter(
                    'device_event_evicted'
                )
        });
        return this.queueInstance;
    }

    private getStreamBatcher() {
        this.streamBatcher ??= emSyncPushBatch<{entries: DeviceEventEntry[]}>({
            lingerMs: tuning.energy.emSyncPushBatchMs,
            maxEntries: tuning.energy.emSyncPushBatchMaxEntries,
            append: async (groups) => {
                let stored: boolean[];
                let reason: 'refused' | 'error' = 'refused';
                try {
                    stored =
                        await this.deviceEventStream.appendDeviceEventMessages(
                            groups.map((group) => group.entries)
                        );
                } catch (err) {
                    if (!isRedisWriteBackpressureError(err)) reason = 'error';
                    this.logger.error(
                        'device-event Redis-first append failed',
                        {err}
                    );
                    stored = groups.map(() => false);
                }
                const refused = stored.filter((ok) => !ok).length;
                if (refused > 0) {
                    this.observabilityRecorder.incrementLabeledCounter(
                        'device_event_stream_append_errors',
                        {reason},
                        refused
                    );
                }
                return stored;
            }
        });
        return this.streamBatcher;
    }

    public startFlushTimer(): void {
        if (this.flushTimer) return;
        this.flushTimer = setInterval(
            this.flushQueue,
            tuning.deviceEvents.flushIntervalMs
        );
        this.flushTimer.unref?.();
    }

    public stopFlushTimer(): void {
        if (!this.flushTimer) return;
        clearInterval(this.flushTimer);
        this.flushTimer = null;
    }

    private recordUnarmedIfAny(): void {
        if (this.flushTimer) return;
        this.observabilityRecorder.incrementCounter(
            'device_event_unarmed_calls'
        );
    }

    // Whole batch failed — requeue with a retry budget so a transient DB blip
    // doesn't lose changes, but a permanently poisoned batch can't loop forever.
    private requeueFailed(entries: QueuedEntry[]): void {
        this.observabilityRecorder.incrementCounter(
            'device_event_write_errors'
        );
        const queue = this.getQueue();
        for (const entry of entries) {
            const attempts = (entry._retryCount ?? 0) + 1;
            if (attempts >= tuning.deviceEvents.maxRetries) {
                this.observabilityRecorder.incrementCounter(
                    'device_event_write_dropped'
                );
                continue;
            }
            queue.push({...entry, _retryCount: attempts});
        }
    }

    private async flushQueueOnce(): Promise<void> {
        const queue = this.getQueue();
        if (queue.size === 0) return;

        if (this.observabilityRecorder.isDbWritesDisabled()) {
            // Hold the queue until writes re-enable; BoundedQueue caps memory.
            this.observabilityRecorder.incrementCounter(
                'device_event_flushes_skipped'
            );
            return;
        }

        this.observabilityRecorder.incrementCounter('device_event_flushes');
        const entries = queue.drain();
        const start = performance.now();
        try {
            // A row the database refuses is isolated and dropped; the rest commit.
            const outcome = await isolatePoisonRows(entries, async (chunk) => {
                await this.writeDeviceEventRow.writeDeviceEventRowBatch(
                    chunk.map(entryToBatchRow)
                );
            });
            for (const {row, error} of outcome.poison) {
                this.observabilityRecorder.incrementCounter(
                    'device_event_write_dropped'
                );
                this.logger.error(
                    'device event row dropped for %s (%s.%s)',
                    row.shellyId,
                    row.component,
                    row.field,
                    {err: error}
                );
            }
            if (outcome.retry.length > 0) {
                this.logger.warn(
                    'device event batch flush failed (%d rows)',
                    outcome.retry.length
                );
                this.requeueFailed(outcome.retry);
            }
        } finally {
            this.observabilityRecorder.recordDbTiming(
                'device_event_flush',
                performance.now() - start
            );
        }
    }

    private readonly flushQueue = (): Promise<void> => {
        if (this.inFlightFlush) return this.inFlightFlush;
        this.inFlightFlush = this.flushQueueOnce().finally(() => {
            this.inFlightFlush = null;
        });
        return this.inFlightFlush;
    };

    private pushToQueue(entry: DeviceEventEntry): void {
        this.recordUnarmedIfAny();
        const queue = this.getQueue();
        queue.push(entry);
        if (queue.size >= tuning.deviceEvents.queueMax && !this.inFlightFlush) {
            void this.flushQueue();
        }
    }

    // Persist every entry (never coalesced — one row each) and broadcast the same
    // rows live. One home for both the status-delta and device-event capture.
    private record(device: AbstractDevice, entries: DeviceEventEntry[]): void {
        if (entries.length === 0) return;
        const fence = deviceFence(device.shellyID);
        const stamped = entries.map((entry) =>
            fence ? {...stampEntry(entry), fence} : stampEntry(entry)
        );
        this.observabilityRecorder.incrementCounter(
            'device_event_entries',
            stamped.length
        );

        if (tuning.deviceEvents.redisFirst) {
            let pending: Promise<void>;
            pending = this.getStreamBatcher()({entries: stamped})
                .then((stored) => {
                    if (!stored) {
                        for (const entry of stamped) this.pushToQueue(entry);
                    }
                })
                .finally(() => this.pendingStreamAppends.delete(pending));
            this.pendingStreamAppends.add(pending);
            emitDeviceChange(device, entries);
            return;
        }
        if (tuning.deviceEvents.redisShadow) {
            void this.deviceEventStream.appendDeviceEventEntriesBestEffort(
                stamped
            );
        }

        for (const entry of stamped) this.pushToQueue(entry);
        emitDeviceChange(device, entries);
    }

    // One call per NotifyStatus: the leaf changes FM computed at the merge boundary.
    public captureChanges(input: CaptureInput): void {
        const shellyId = input.device.shellyID;
        this.record(
            input.device,
            changesToEntries({
                deviceId: input.device.id,
                shellyId,
                organizationId: getDeviceOrg(shellyId),
                tsEpochSec: input.tsEpochSec,
                changes: input.changes,
                source: input.source
            })
        );
    }

    // Records projected rows under the promoted device.
    public captureProjectedChanges(input: ProjectedChangeInput): void {
        this.record(
            input.sourceDevice,
            changesToEntries({
                deviceId: input.deviceId,
                shellyId: input.shellyId,
                organizationId: input.organizationId,
                tsEpochSec: input.tsEpochSec,
                changes: input.changes
            })
        );
    }

    // One call per device-reported event (button push, config_changed, ...). An
    // event is a point in time, not a transition — prev is null, the payload (if
    // any) is next, kind is 'event'.
    public captureDeviceEvent(input: DeviceEventInput): void {
        const shellyId = input.device.shellyID;
        const organizationId = getDeviceOrg(shellyId);
        // Same rule as the event journal: routine events only in device debug.
        if (
            !shouldJournalDeviceEvent(
                organizationId ?? '',
                shellyId,
                `Shelly.Event.${input.component}.${input.event}`
            )
        ) {
            return;
        }
        this.record(input.device, [
            {
                ts: epochSecToIso(input.tsEpochSec),
                deviceId: input.device.id,
                shellyId,
                organizationId,
                component: input.component,
                field: input.event,
                prev: null,
                next: input.data ?? null,
                kind: 'event',
                source: 'device'
            }
        ]);
    }

    public async flush(): Promise<void> {
        while (true) {
            const pending = [...this.pendingStreamAppends];
            if (pending.length > 0) await Promise.all(pending);
            await this.flushQueue();
            if (
                this.pendingStreamAppends.size === 0 &&
                this.getQueue().size === 0
            ) {
                return;
            }
        }
    }
}
