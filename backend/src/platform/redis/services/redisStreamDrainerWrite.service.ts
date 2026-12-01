// Writes coalesced batches for one drain cycle: per-key ordering, quarantine,
// poison cap, then one ack for what landed.

import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {
    isDatabaseUnavailableError,
    isPermanentDataError
} from '../../shared/services/postgresErrorClass';
import {sleep} from '../../shared/services/sleep';
import {DrainAck} from './redisStreamDrainerAck.service';

import type {StreamEntry} from '../RedisStream';
import type {
    DrainContext,
    ProcessStream
} from '../types/redisStreamDrainer.types';

/** What one write cycle has settled so far. */
interface WriteRound {
    stream: ProcessStream;
    held: Set<string>;
    succeeded: Set<string>;
    dropped: Set<string>;
    failed: Set<string>;
    writeFailed: boolean;
}

/** What the drain loop uses of its write helpers. */
export interface DrainWriteContract
    extends Pick<DrainWrite, 'writeCycle' | 'processBatch'> {}

@Injectable()
export class DrainWrite implements DrainWriteContract {
    public constructor(
        private readonly ack: DrainAck,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private orderingKeysOf<B>(ctx: DrainContext<B>, b: B): string[] {
        const {config} = ctx;
        return config.orderingKeysOf
            ? [...new Set(config.orderingKeysOf(b))]
            : config.orderingKeyOf
              ? [config.orderingKeyOf(b)]
              : [];
    }

    private hold(
        round: WriteRound,
        ids: string[],
        orderingKeys: string[]
    ): void {
        for (const id of ids) round.failed.add(id);
        for (const key of orderingKeys) round.held.add(key);
    }

    // One write per key, so only a key whose own entries fail stays held.
    private async writeEachKey<B>(
        ctx: DrainContext<B>,
        round: WriteRound,
        b: B
    ): Promise<void> {
        for (const part of ctx.config.splitByKey?.(b) ?? []) {
            await this.writeOne(
                ctx,
                round,
                part,
                this.orderingKeysOf(ctx, part)
            );
        }
    }

    private countHeldDeliveries<B>(ctx: DrainContext<B>, ids: string[]): void {
        if (ctx.config.dropFailedBatches === false) return;
        const {heldDeliveries} = ctx.state;
        for (const id of ids)
            heldDeliveries.set(id, (heldDeliveries.get(id) ?? 0) + 1);
    }

    // A batch the store will never take, or one past the delivery cap, leaves the
    // stream once the dead letter store holds it. True when it was let go.
    private async letGo<B>(
        ctx: DrainContext<B>,
        round: WriteRound,
        b: B,
        ids: string[],
        err: unknown
    ): Promise<boolean> {
        const {config} = ctx;
        // A value PostgreSQL rejects outright never becomes acceptable,
        // so retaining it is not caution: it blocks its ordering key and
        // every later entry for that key, permanently. Quarantine it and
        // let the rest of the key drain. Retryable failures still hold.
        if (
            isPermanentDataError(err) &&
            (await this.ack.keepQuarantined(ctx, b, err))
        ) {
            config.logger.error(
                '%s quarantining batch PostgreSQL will never accept ids=%s',
                config.name,
                ids.join(','),
                {err}
            );
            this.observabilityRecorder.incrementCounter(
                config.counters.poisonDropped,
                ids.length
            );
            for (const id of ids) round.succeeded.add(id);
            return true;
        }
        if (
            (await this.ack.deliveredPastCap(ctx, round.stream, ids, err)) &&
            (await this.ack.keepQuarantined(ctx, b, err))
        ) {
            config.logger.error(
                '%s dropping batch that failed past %d deliveries ids=%s',
                config.name,
                config.drainTuning.poisonDeliveries,
                ids.join(','),
                {err}
            );
            this.observabilityRecorder.incrementCounter(
                config.counters.poisonDropped,
                ids.length
            );
            for (const id of ids) round.dropped.add(id);
            return true;
        }
        return false;
    }

    private async writeOne<B>(
        ctx: DrainContext<B>,
        round: WriteRound,
        b: B,
        orderingKeys: string[]
    ): Promise<void> {
        const {config} = ctx;
        const ids = [...config.sourceIdsOf(b)];
        const splits = Boolean(config.splitByKey) && orderingKeys.length > 1;
        if (orderingKeys.some((key) => round.held.has(key))) {
            if (splits) return this.writeEachKey(ctx, round, b);
            this.hold(round, ids, orderingKeys);
            this.countHeldDeliveries(ctx, ids);
            return;
        }
        try {
            await this.ack.timed(ctx, 'write', () => config.writeBatch(b));
            for (const id of ids) round.succeeded.add(id);
        } catch (err) {
            this.observabilityRecorder.incrementCounter(
                config.counters.drainErrors,
                ids.length
            );
            if (await this.letGo(ctx, round, b, ids, err)) return;
            // In an outage every key fails alike; writing them one by one only waits longer.
            if (splits && !isDatabaseUnavailableError(err)) {
                return this.writeEachKey(ctx, round, b);
            }
            this.hold(round, ids, orderingKeys);
            round.writeFailed = true;
            config.logger.warn('%s drain batch failed', config.name, {err});
        }
    }

    // Workers take batches in order; each first waits for the earlier batch
    // of every key it holds, so a key stays in order while other keys write
    // at once. One worker is the plain sequential cycle.
    private async writeAll<B>(
        ctx: DrainContext<B>,
        round: WriteRound,
        batches: B[]
    ): Promise<void> {
        const keyTail = new Map<string, Promise<void>>();
        let next = 0;
        const worker = async (): Promise<void> => {
            while (next < batches.length) {
                const b = batches[next++];
                const orderingKeys = this.orderingKeysOf(ctx, b);
                const after = orderingKeys.flatMap((k) => keyTail.get(k) ?? []);
                const run = Promise.all(after).then(() =>
                    this.writeOne(ctx, round, b, orderingKeys)
                );
                for (const key of orderingKeys) keyTail.set(key, run);
                await run;
            }
        };
        const concurrency = ctx.config.drainTuning.writeConcurrency ?? 1;
        const workers = await Promise.allSettled(
            Array.from({length: Math.min(concurrency, batches.length)}, worker)
        );
        const thrown = workers.find((w) => w.status === 'rejected');
        if (thrown) throw thrown.reason;
    }

    // Keys in `held` have an older unwritten entry. A batch holding one waits
    // unacked, and its other keys then wait too, so every key keeps its order.
    public async writeCycle<B>(
        ctx: DrainContext<B>,
        stream: ProcessStream,
        batches: B[],
        held: Set<string>
    ): Promise<{written: number; failed: boolean}> {
        if (batches.length === 0) return {written: 0, failed: false};
        const round: WriteRound = {
            stream,
            held,
            succeeded: new Set(),
            dropped: new Set(),
            failed: new Set(),
            writeFailed: false
        };
        await this.writeAll(ctx, round, batches);
        const {succeeded, dropped, failed} = round;
        for (const id of failed) {
            succeeded.delete(id);
            dropped.delete(id);
        }
        for (const id of dropped) succeeded.delete(id);
        if (succeeded.size > 0) {
            this.observabilityRecorder.incrementCounter(
                ctx.config.counters.drained,
                succeeded.size
            );
        }
        const settled = [...succeeded, ...dropped];
        for (const id of settled) ctx.state.heldDeliveries.delete(id);
        await this.ack.timed(ctx, 'ack', () =>
            this.ack.ackOrLog(ctx, stream, settled)
        );
        if (failed.size > 0) await sleep(ctx.config.drainTuning.retryMs);
        return {written: settled.length, failed: round.writeFailed};
    }

    public async processBatch<B>(
        ctx: DrainContext<B>,
        stream: ProcessStream,
        entries: StreamEntry[]
    ): Promise<void> {
        await this.writeCycle(
            ctx,
            stream,
            await this.ack.coalesceCycle(ctx, stream, entries),
            ctx.state.blockedKeys
        );
    }
}
