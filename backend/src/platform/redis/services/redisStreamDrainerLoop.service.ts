// The drain loop itself: leader gate, reclaim, read, top-up, read-ahead and
// the per-cycle error guard. Each step takes the loop's context.

import {Injectable} from '@nestjs/common';

import {ObservabilityRecorder} from '../../observability/services/observabilityRecorder.service';
import {sleep} from '../../shared/services/sleep';
import {runDrainCycle} from './redisRunDrainCycle.service';
import {DrainAck} from './redisStreamDrainerAck.service';
import {DrainWrite} from './redisStreamDrainerWrite.service';

import type {StreamEntry} from '../RedisStream';
import type {
    DrainContext,
    DrainStream
} from '../types/redisStreamDrainer.types';

/** What the loop carries from one pass to the next. */
interface LoopMemory<B> {
    lastReclaimMs: number;
    ahead: Promise<B[] | null> | null;
}

/** What a stream drainer uses of the loop. */
export interface DrainLoopContract extends Pick<DrainLoop, 'run'> {}

@Injectable()
export class DrainLoop implements DrainLoopContract {
    public constructor(
        private readonly ack: DrainAck,
        private readonly write: DrainWrite,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    // Writes this consumer's pending entries in stream order, so each key's
    // oldest entry goes first. A full pass leaves only still-failing keys blocked.
    private async replayPending<B>(
        ctx: DrainContext<B>,
        stream: DrainStream
    ): Promise<void> {
        const {config, state} = ctx;
        const held = new Set<string>();
        let complete = false;
        let after = '0';
        try {
            while (
                !state.stopped &&
                config.leaderGate.isLeader(config.leaderName)
            ) {
                const page = await ctx.io.readPending(
                    ctx.config,
                    stream,
                    config.drainTuning.batchSize,
                    after
                );
                const batches = await this.ack.coalesceCycle(
                    ctx,
                    stream,
                    page.entries
                );
                const result = await this.write.writeCycle(
                    ctx,
                    stream,
                    batches,
                    held
                );
                if (page.done) {
                    complete = true;
                    return;
                }
                // Every write failing (an outage) ends the pass; the next pass retries it.
                if (result.failed && result.written === 0) return;
                after = page.nextId;
            }
        } finally {
            // Keys held before a pass ends early or throws stay held.
            if (complete) state.blockedKeys = held;
            else for (const key of held) state.blockedKeys.add(key);
        }
    }

    // The next delivery, read without waiting and coalesced while this one writes.
    // Its writes start only after this cycle ends, so a failure still blocks them.
    private readAhead<B>(
        ctx: DrainContext<B>,
        stream: DrainStream
    ): Promise<B[] | null> {
        const {config} = ctx;
        return this.ack
            .timed(ctx, 'read', () =>
                ctx.io.readNext(
                    ctx.config,
                    stream,
                    config.drainTuning.batchSize,
                    1
                )
            )
            .then((entries) =>
                entries.length > 0
                    ? this.ack.coalesceCycle(ctx, stream, entries)
                    : null
            )
            .catch((err) => {
                // Its entries stay pending and are reclaimed like a crashed cycle.
                config.logger.warn('%s read-ahead failed', config.name, {err});
                return null;
            });
    }

    private cycleOptions<B>(ctx: DrainContext<B>) {
        const {config} = ctx;
        return {
            name: config.name,
            logger: config.logger,
            retryMs: config.drainTuning.retryMs,
            cycleErrorsCounter: config.counters.cycleErrors
        };
    }

    // Replays blocked keys, then claims a crashed consumer's entries. True when
    // the pass was cut short by a recreated stream group.
    private async reclaimOnce<B>(
        ctx: DrainContext<B>,
        stream: DrainStream
    ): Promise<boolean> {
        const {config, state} = ctx;
        try {
            if (state.blockedKeys.size > 0) {
                await this.replayPending(ctx, stream);
            }
            const reclaimed = await ctx.io.claimIdle(
                ctx.config,
                stream,
                config.redisTuning.leaderLeaseMs * 2,
                config.drainTuning.batchSize
            );
            if (reclaimed.length > 0) {
                this.observabilityRecorder.incrementCounter(
                    config.counters.reclaimed
                );
                await this.write.processBatch(ctx, stream, reclaimed);
            }
        } catch (err) {
            if (await ctx.io.heal(ctx.config, stream, err)) return true;
            config.logger.warn('%s reclaim cycle failed', config.name, {err});
        }
        return false;
    }

    // After a bounded wait, takes what accumulated into the same delivery.
    private async topUp<B>(
        ctx: DrainContext<B>,
        stream: DrainStream,
        entries: StreamEntry[]
    ): Promise<void> {
        const {config} = ctx;
        const {batchSize, batchWindowMs = 0} = config.drainTuning;
        if (batchWindowMs <= 0 || entries.length >= batchSize) return;
        await sleep(batchWindowMs);
        const remaining = batchSize - entries.length;
        if (remaining <= 0) return;
        try {
            // Entries already had a bounded wait above. This
            // read only drains what accumulated in that window.
            entries.push(
                ...(await ctx.io.readNext(ctx.config, stream, remaining, 1))
            );
        } catch (err) {
            // The entries already read are pending on this consumer; write them now.
            if (!(await ctx.io.heal(ctx.config, stream, err))) {
                config.logger.warn(
                    '%s top-up readGroup failed, processing %d read entries',
                    config.name,
                    entries.length,
                    {err}
                );
            }
        }
    }

    // One read. Null means the pass ends here (read failed or came back empty).
    private async readEntries<B>(
        ctx: DrainContext<B>,
        stream: DrainStream
    ): Promise<StreamEntry[] | null> {
        const {config} = ctx;
        const {batchSize, blockMs, retryMs} = config.drainTuning;
        let entries: StreamEntry[];
        try {
            entries = await this.ack.timed(ctx, 'read', () =>
                ctx.io.readNext(ctx.config, stream, batchSize, blockMs)
            );
        } catch (err) {
            if (await ctx.io.heal(ctx.config, stream, err)) return null;
            config.logger.warn('%s readGroup failed', config.name, {err});
            await sleep(retryMs);
            return null;
        }
        if (entries.length === 0) return null;
        await this.topUp(ctx, stream, entries);
        return entries;
    }

    // One pass of the loop: leader check, reclaim, then a delivery written.
    private async drainPass<B>(
        ctx: DrainContext<B>,
        stream: DrainStream,
        memory: LoopMemory<B>
    ): Promise<void> {
        const {config, state} = ctx;
        if (!config.leaderGate.isLeader(config.leaderName)) {
            // A delivery read ahead is left pending for the next leader.
            memory.ahead = null;
            state.heldDeliveries.clear();
            await sleep(config.redisTuning.leaderRenewMs);
            return;
        }
        const nowMs = Date.now();
        let reclaimDue =
            nowMs - memory.lastReclaimMs > config.redisTuning.leaderLeaseMs;
        // Entries read ahead are pending too: they are written before a reclaim could claim them again.
        if (reclaimDue && !memory.ahead) {
            memory.lastReclaimMs = nowMs;
            reclaimDue = false;
            if (await this.reclaimOnce(ctx, stream)) return;
        }
        const prefetch = Boolean(config.drainTuning.prefetch);
        const ready = memory.ahead ? await memory.ahead : null;
        memory.ahead = null;
        if (ready) {
            if (prefetch && !reclaimDue) {
                memory.ahead = this.readAhead(ctx, stream);
            }
            await runDrainCycle(async () => {
                await this.write.writeCycle(
                    ctx,
                    stream,
                    ready,
                    state.blockedKeys
                );
            }, this.cycleOptions(ctx));
            return;
        }
        const entries = await this.readEntries(ctx, stream);
        if (!entries) return;
        if (prefetch && !reclaimDue) {
            memory.ahead = this.readAhead(ctx, stream);
        }
        await runDrainCycle(
            () => this.write.processBatch(ctx, stream, entries),
            this.cycleOptions(ctx)
        );
    }

    public async run<B>(
        ctx: DrainContext<B>,
        stream: DrainStream
    ): Promise<void> {
        const {config, state} = ctx;
        const memory: LoopMemory<B> = {lastReclaimMs: 0, ahead: null};
        await ctx.io.awaitReady(
            ctx.config,
            stream,
            config.drainTuning.retryMs,
            () => state.stopped
        );
        while (!state.stopped) {
            // A dead loop would keep the leader lease and stop this stream for good.
            try {
                await this.drainPass(ctx, stream, memory);
            } catch (err) {
                this.observabilityRecorder.incrementCounter(
                    config.counters.cycleErrors
                );
                config.logger.error('%s drain loop failed', config.name, {
                    err
                });
                await sleep(config.drainTuning.retryMs);
            }
        }
    }
}
