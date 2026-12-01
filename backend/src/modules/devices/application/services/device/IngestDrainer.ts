// Drains every ingestion lane through a pluggable writer (Agent 1 supplies it).
import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {
    recoverMissingGroup,
    type StreamEntry
} from '../../../../../platform/redis/RedisStream';
import {ensureGroupReady} from '../../../../../platform/redis/services/redisEnsureGroupReady.service';
import {runDrainCycle} from '../../../../../platform/redis/services/redisRunDrainCycle.service';
import {getInstanceId} from '../../../../../platform/redis/utils/redisInstanceId.util';
import {bestEffort} from '../../../../../platform/shared/services/fireAndForget';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {sleep} from '../../../../../platform/shared/services/sleep';
import {getLane, laneCount} from './IngestStream';

const GROUP = 'device-ingest-drainer';
// Unique per process. Two FM instances sharing a Redis stream must have
// different consumer names — see Redis XREADGROUP docs.
const CONSUMER = `${getInstanceId()}-${process.pid}`;

export type IngestWriter = (
    lane: number,
    fields: Record<string, string>
) => Promise<void>;

// Narrow stream surface used by processBatch — lets tests inject a fake
// without constructing a full RedisStream (which needs Redis + ioredis).
export interface IngestProcessBatchStream {
    pendingDeliveryCounts(
        group: string,
        ids: string[]
    ): Promise<Map<string, number>>;
    ack(group: string, ids: string[]): Promise<void>;
}

/** The ingest lane drain, as the app boot starts and stops it. */
export interface IngestLaneDrain {
    partitionPoisonEntries(
        entries: readonly StreamEntry[],
        deliveryCounts: ReadonlyMap<string, number>,
        cap: number
    ): {live: StreamEntry[]; poison: StreamEntry[]};
    processBatch(
        stream: IngestProcessBatchStream,
        entries: StreamEntry[],
        lane: number,
        writer: IngestWriter
    ): Promise<void>;
    startIngestDrainer(writer: IngestWriter): void;
    stopIngestDrainer(): Promise<void>;
}

/** Owns the running ingest lane drainers. */
@Injectable()
export class IngestDrainer implements IngestLaneDrain {
    private readonly logger = getLogger('device-ingest-drainer');
    private readonly stopFlags = new Map<number, boolean>();
    private readonly handles = new Map<number, Promise<void>>();

    // Pure: split entries into ones we'll feed the writer and ones whose
    // pending delivery-count is over the cap (poison). Caller acks the poison
    // set separately so the loop classifier stays free of side effects.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public partitionPoisonEntries(
        entries: readonly StreamEntry[],
        deliveryCounts: ReadonlyMap<string, number>,
        cap: number
    ): {live: StreamEntry[]; poison: StreamEntry[]} {
        const live: StreamEntry[] = [];
        const poison: StreamEntry[] = [];
        for (const entry of entries) {
            if ((deliveryCounts.get(entry.id) ?? 0) > cap) poison.push(entry);
            else live.push(entry);
        }
        return {live, poison};
    }

    public async processBatch(
        stream: IngestProcessBatchStream,
        entries: StreamEntry[],
        lane: number,
        writer: IngestWriter
    ): Promise<void> {
        const cap = tuning.ingest.drainerPoisonDeliveries;
        const deliveryCounts = await this.fetchDeliveryCountsSafe(
            stream,
            lane,
            entries.map((e) => e.id)
        );
        const {live, poison} = this.partitionPoisonEntries(
            entries,
            deliveryCounts,
            cap
        );
        await this.ackPoisonEntries(stream, lane, poison, deliveryCounts, cap);

        const succeeded: string[] = [];
        let failed = 0;
        for (const entry of live) {
            try {
                await writer(lane, entry.fields);
                succeeded.push(entry.id);
                this.observabilityRecorder.incrementLabeledCounter(
                    'device_ingest_drained_total',
                    {lane: String(lane)}
                );
            } catch (err) {
                failed++;
                this.observabilityRecorder.incrementCounter(
                    'device_ingest_drain_errors'
                );
                this.logger.warn('lane=%d row failed id=%s', lane, entry.id, {
                    err
                });
            }
        }
        if (succeeded.length > 0) await stream.ack(GROUP, succeeded);
        if (failed > 0) await sleep(tuning.ingest.drainerRetryMs);
    }

    public startIngestDrainer(writer: IngestWriter): void {
        const total = laneCount();
        for (let lane = 0; lane < total; lane++) {
            if (this.handles.has(lane)) continue;
            this.stopFlags.set(lane, false);
            this.handles.set(lane, this.drainLane(lane, writer));
        }
    }

    public async stopIngestDrainer(): Promise<void> {
        for (const lane of this.handles.keys()) this.stopFlags.set(lane, true);
        await Promise.all(
            Array.from(this.handles.values()).map((p) =>
                bestEffort('ingest-drainer.lane-shutdown', p)
            )
        );
        this.handles.clear();
        this.stopFlags.clear();
    }

    // Fetch the XPENDING delivery counts for the supplied ids. Fails open with
    // an empty map so a Redis hiccup never blocks the normal drain.
    private async fetchDeliveryCountsSafe(
        stream: IngestProcessBatchStream,
        lane: number,
        ids: string[]
    ): Promise<Map<string, number>> {
        try {
            return await stream.pendingDeliveryCounts(GROUP, ids);
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                'ingest_pending_counts_failed'
            );
            this.logger.warn('lane=%d pendingDeliveryCounts failed', lane, {
                err
            });
            return new Map();
        }
    }

    // Ack the poison ids and emit the metric. Returns silently when there are
    // none so the caller doesn't have to branch.
    private async ackPoisonEntries(
        stream: IngestProcessBatchStream,
        lane: number,
        poison: readonly StreamEntry[],
        deliveryCounts: ReadonlyMap<string, number>,
        cap: number
    ): Promise<void> {
        if (poison.length === 0) return;
        for (const entry of poison) {
            this.logger.error(
                'device ingest lane=%d: dropping poison id=%s (delivered %d times > %d cap)',
                lane,
                entry.id,
                deliveryCounts.get(entry.id) ?? 0,
                cap
            );
        }
        this.observabilityRecorder.incrementLabeledCounter(
            'device_ingest_poison_dropped_total',
            {lane: String(lane)},
            poison.length
        );
        await stream.ack(
            GROUP,
            poison.map((p) => p.id)
        );
    }

    private async drainLane(lane: number, writer: IngestWriter): Promise<void> {
        const stream = getLane(lane);
        await ensureGroupReady({
            source: 'ingest-lane',
            retryMs: tuning.ingest.drainerRetryMs,
            isStopped: () => this.stopFlags.get(lane) === true,
            ensure: () => stream.ensureGroup(GROUP, '0')
        });
        let lastReclaimMs = 0;
        while (!this.stopFlags.get(lane)) {
            // PEL reclaim per lane.
            const nowMs = Date.now();
            if (nowMs - lastReclaimMs > tuning.redis.leaderLeaseMs) {
                lastReclaimMs = nowMs;
                try {
                    const reclaimed = await stream.autoclaim(
                        GROUP,
                        CONSUMER,
                        tuning.redis.leaderLeaseMs * 2,
                        tuning.ingest.drainerBatchSize
                    );
                    if (reclaimed.length > 0) {
                        this.observabilityRecorder.incrementLabeledCounter(
                            'device_ingest_reclaimed_total',
                            {lane: String(lane)}
                        );
                        await this.processBatch(
                            stream,
                            reclaimed,
                            lane,
                            writer
                        );
                    }
                } catch (err) {
                    this.logger.warn('lane=%d autoclaim cycle failed', lane, {
                        err
                    });
                }
            }
            let entries: StreamEntry[];
            try {
                entries = await stream.readGroup({
                    group: GROUP,
                    consumer: CONSUMER,
                    count: tuning.ingest.drainerBatchSize,
                    blockMs: tuning.ingest.drainerBlockMs
                });
            } catch (err) {
                // Lane stream expired while idle — recreate the group.
                const healed = await recoverMissingGroup(err, {
                    source: 'ingest-lane',
                    recreate: () => stream.ensureGroup(GROUP, '0')
                });
                if (healed) continue;
                this.logger.warn('lane=%d readGroup failed', lane, {err});
                await sleep(tuning.ingest.drainerRetryMs);
                continue;
            }
            if (entries.length === 0) continue;
            // An ack failure (Redis restart) must not end this lane's loop.
            await runDrainCycle(
                () => this.processBatch(stream, entries, lane, writer),
                {
                    name: `ingest lane=${lane}`,
                    logger: this.logger,
                    retryMs: tuning.ingest.drainerRetryMs,
                    cycleErrorsCounter: 'device_ingest_drain_errors'
                }
            );
        }
    }
}
