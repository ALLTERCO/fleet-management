// Shared leader-gated Redis-stream drainer: read a consumer group, coalesce
// entries into write-batches, write, ack, drop poison, and recover a crashed
// consumer's in-flight entries via autoclaim. Each drainer supplies its stream,
// coalescer, writer, names, counters and tuning. Used by the status and em-sync
// drainers (single-stream coalesce-and-write); audit/ingest differ and keep
// their own loops. The loop steps live in the redisStreamDrainer* sibling
// files; every call that names the consumer group goes through DrainIo.

import {Injectable, type Type} from '@nestjs/common';

import {bestEffort} from '../../shared/services/fireAndForget';
import {
    type PendingPage,
    recoverMissingGroup,
    type StreamEntry
} from '../RedisStream';
import {ensureGroupReady} from './redisEnsureGroupReady.service';
import {LeaderGate} from './redisLeaderGate.service';
import {DrainAck} from './redisStreamDrainerAck.service';
import {DrainLoop} from './redisStreamDrainerLoop.service';
import {DrainWrite} from './redisStreamDrainerWrite.service';

import type {
    DrainContext,
    DrainIoContract,
    DrainNames,
    DrainStream,
    ProcessStream,
    StreamDrain,
    StreamDrainerConfig
} from '../types/redisStreamDrainer.types';

export type {
    CoalesceOutput,
    DrainCounters,
    DrainStream,
    ProcessStream,
    StreamDrain,
    StreamDrainerConfig
} from '../types/redisStreamDrainer.types';

/** The stream calls that name the consumer group, for one drain loop. */
@Injectable()
export class DrainIo implements DrainIoContract {
    /** True when the entries were also deleted. */
    public async ack(
        config: DrainNames,
        stream: ProcessStream,
        ids: string[],
        deleteAcked: boolean | undefined
    ): Promise<boolean> {
        if (deleteAcked && stream.ackAndDelete) {
            await stream.ackAndDelete(config.group, ids);
            return true;
        }
        await stream.ack(config.group, ids);
        return false;
    }

    public pendingCounts(
        config: DrainNames,
        stream: ProcessStream,
        ids: string[]
    ): Promise<Map<string, number>> {
        return stream.pendingDeliveryCounts(config.group, ids);
    }

    public readNext(
        config: DrainNames,
        stream: DrainStream,
        count: number,
        blockMs: number
    ): Promise<StreamEntry[]> {
        return stream.readGroup({
            group: config.group,
            consumer: config.consumer,
            count,
            blockMs
        });
    }

    public readPending(
        config: DrainNames,
        stream: DrainStream,
        count: number,
        startId: string
    ): Promise<PendingPage> {
        return stream.readPending(
            config.group,
            config.consumer,
            count,
            startId
        );
    }

    public claimIdle(
        config: DrainNames,
        stream: DrainStream,
        minIdleMs: number,
        count: number
    ): Promise<StreamEntry[]> {
        return stream.autoclaim(
            config.group,
            config.consumer,
            minIdleMs,
            count
        );
    }

    public awaitReady(
        config: DrainNames,
        stream: DrainStream,
        retryMs: number,
        isStopped: () => boolean
    ): Promise<void> {
        return ensureGroupReady({
            source: config.name,
            retryMs,
            isStopped,
            ensure: () => stream.ensureGroup(config.group, '0')
        });
    }

    /** True when the group was missing and has been recreated. */
    public heal(
        config: DrainNames,
        stream: DrainStream,
        err: unknown
    ): Promise<boolean> {
        return recoverMissingGroup(err, {
            source: config.name,
            recreate: () => stream.ensureGroup(config.group, '0')
        });
    }
}

/** What StreamDrainer offers its takers. */
export interface StreamDrainerContract
    extends Pick<StreamDrainer, 'createStreamDrainer'> {}

@Injectable()
export class StreamDrainer implements StreamDrainerContract {
    public constructor(
        private readonly leaderGate: LeaderGate,
        private readonly io: DrainIo,
        private readonly loop: DrainLoop,
        private readonly write: DrainWrite
    ) {}

    /** One stream's drain loop, built with the leader gate this drainer holds. */
    public createStreamDrainer<B>(config: StreamDrainerConfig<B>): StreamDrain {
        const ctx: DrainContext<B> = {
            config: {...config, leaderGate: this.leaderGate},
            io: this.io,
            state: {
                stopped: false,
                done: undefined,
                blockedKeys: new Set(),
                heldDeliveries: new Map()
            }
        };
        return {
            processBatch: (stream, entries) =>
                this.write.processBatch(ctx, stream, entries),
            start: () => {
                if (ctx.state.done) return;
                ctx.state.stopped = false;
                void this.leaderGate.startLeaderGate(config.leaderName);
                ctx.state.done = this.loop.run(ctx, config.getStream());
            },
            stop: async () => {
                ctx.state.stopped = true;
                if (ctx.state.done) {
                    await bestEffort(
                        `${config.name}-drainer.shutdown`,
                        ctx.state.done
                    );
                }
                ctx.state.done = undefined;
            }
        };
    }
}

/** Every provider a StreamDrainer needs besides the leader gate. */
export function streamDrainerParts(): Type[] {
    return [DrainIo, DrainAck, DrainWrite, DrainLoop];
}
