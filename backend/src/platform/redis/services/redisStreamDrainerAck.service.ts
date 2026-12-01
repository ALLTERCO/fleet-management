// Drain step helpers: timing, ack, poison cap, quarantine and coalescing of
// one delivery. Each takes the drain loop's context.

import {Injectable} from '@nestjs/common';

import {HISTOGRAM_DEFS} from '../../observability/metricNames';
import {histogram} from '../../observability/services/metrics';
import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {isTransientDatabaseError} from '../../shared/services/postgresErrorClass';

import type {StreamEntry} from '../RedisStream';
import type {
    DrainContext,
    ProcessStream
} from '../types/redisStreamDrainer.types';

const stepDef = HISTOGRAM_DEFS.stream_drain_step_seconds;
const stepSeconds = histogram({
    name: stepDef.prometheusName,
    help: stepDef.help,
    labelNames: ['stream', 'step'] as const,
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]
});

/** What the drain loop uses of its ack helpers. */
export interface DrainAckContract
    extends Pick<
        DrainAck,
        | 'timed'
        | 'ackOrLog'
        | 'deliveredPastCap'
        | 'keepQuarantined'
        | 'coalesceCycle'
    > {}

@Injectable()
export class DrainAck implements DrainAckContract {
    // Where a drain cycle spends its time: read, coalesce, write, ack.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    public async timed<B, T>(
        ctx: DrainContext<B>,
        step: string,
        run: () => T | Promise<T>
    ): Promise<T> {
        const end = stepSeconds.startTimer({stream: ctx.config.name, step});
        try {
            return await run();
        } finally {
            end();
        }
    }

    public async ackOrLog<B>(
        ctx: DrainContext<B>,
        stream: ProcessStream,
        ids: string[]
    ): Promise<void> {
        if (ids.length === 0) return;
        const {config} = ctx;
        try {
            const deleted = await ctx.io.ack(
                ctx.config,
                stream,
                ids,
                config.deleteAcked
            );
            if (deleted && config.deletedCounter) {
                this.observabilityRecorder.incrementCounter(
                    config.deletedCounter,
                    ids.length
                );
            }
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                config.counters.ackErrors
            );
            config.logger.error(
                '%s ack failed count=%d: %s — entries redeliver via autoclaim',
                config.name,
                ids.length,
                err
            );
        }
    }

    // An outage fails every delivery, so only other failures count to the cap.
    public async deliveredPastCap<B>(
        ctx: DrainContext<B>,
        stream: ProcessStream,
        ids: string[],
        err: unknown
    ): Promise<boolean> {
        const {config, state} = ctx;
        if (config.dropFailedBatches === false) return false;
        if (isTransientDatabaseError(err)) return false;
        let counts: Map<string, number>;
        try {
            counts = await ctx.io.pendingCounts(ctx.config, stream, ids);
        } catch (countErr) {
            config.logger.warn(
                '%s pendingDeliveryCounts failed, keeping batch pending',
                config.name,
                {err: countErr}
            );
            return false;
        }
        return ids.some(
            (id) =>
                (counts.get(id) ?? 0) - (state.heldDeliveries.get(id) ?? 0) >
                config.drainTuning.poisonDeliveries
        );
    }

    // The dead letter store must hold the batch before the stream lets go
    // of it. A failed save keeps the batch pending, as a transient error does.
    public async keepQuarantined<B>(
        ctx: DrainContext<B>,
        batch: B,
        err: unknown
    ): Promise<boolean> {
        const {config} = ctx;
        if (!config.quarantine) return true;
        try {
            await config.quarantine(batch, err);
            return true;
        } catch (saveErr) {
            config.logger.error(
                '%s could not save rejected batch, keeping it pending',
                config.name,
                {err: saveErr}
            );
            return false;
        }
    }

    // Decodes and groups one delivery; poison entries are acked away at once.
    public async coalesceCycle<B>(
        ctx: DrainContext<B>,
        stream: ProcessStream,
        entries: StreamEntry[]
    ): Promise<B[]> {
        const {config} = ctx;
        const {batches, poisonIds} = await this.timed(ctx, 'coalesce', () =>
            config.coalesce(entries)
        );
        if (poisonIds.length > 0) {
            this.observabilityRecorder.incrementCounter(
                config.counters.poison,
                poisonIds.length
            );
            for (const id of poisonIds) {
                config.logger.error(
                    '%s poison id=%s (unparseable entry)',
                    config.name,
                    id
                );
            }
            await this.ackOrLog(ctx, stream, poisonIds);
        }
        return batches;
    }
}
