// Shapes the stream drainer's helper files share.

import type {CounterName} from '../../observability/services/counters';
import type {CategoryLogger} from '../../shared/services/logging/logger';
import type {PendingPage, StreamEntry} from '../RedisStream';
import type {LeaderGate} from '../services/redisLeaderGate.service';

// Narrow surface processBatch needs — tests inject a fake.
export interface ProcessStream {
    ack(group: string, ids: string[]): Promise<void>;
    ackAndDelete?(group: string, ids: string[]): Promise<void>;
    pendingDeliveryCounts(
        group: string,
        ids: string[]
    ): Promise<Map<string, number>>;
}

export interface DrainStream extends ProcessStream {
    ensureGroup(group: string, startId?: string): Promise<void>;
    readGroup(opts: {
        group: string;
        consumer: string;
        count: number;
        blockMs: number;
    }): Promise<StreamEntry[]>;
    autoclaim(
        group: string,
        consumer: string,
        minIdleMs: number,
        count: number
    ): Promise<StreamEntry[]>;
    /** This consumer's own pending entries after startId, in stream order. */
    readPending(
        group: string,
        consumer: string,
        count: number,
        startId: string
    ): Promise<PendingPage>;
}

export interface DrainCounters {
    poison: CounterName;
    poisonDropped: CounterName;
    drained: CounterName;
    drainErrors: CounterName;
    ackErrors: CounterName;
    reclaimed: CounterName;
    cycleErrors: CounterName;
}

export interface CoalesceOutput<B> {
    batches: B[];
    poisonIds: string[];
}

export interface StreamDrainerConfig<B> {
    name: string; // log + recoverMissingGroup source
    group: string;
    leaderName: string;
    consumer: string;
    getStream: () => DrainStream;
    /** May read what the entries refer to before it builds the batches. */
    coalesce: (
        entries: StreamEntry[]
    ) => CoalesceOutput<B> | Promise<CoalesceOutput<B>>;
    sourceIdsOf: (batch: B) => readonly string[];
    /** Preserve FIFO independently for each logical key. */
    orderingKeyOf?: (batch: B) => string;
    /** Preserve FIFO when one atomic write contains several logical keys. */
    orderingKeysOf?: (batch: B) => readonly string[];
    /** The same rows as one batch per ordering key, in order. */
    splitByKey?: (batch: B) => B[];
    /** False for loss-intolerant streams: never ack a repeatedly failing row. */
    dropFailedBatches?: boolean;
    /**
     * Keeps a batch PostgreSQL will never accept somewhere durable before it
     * is acked away. When this throws, the batch stays pending.
     */
    quarantine?: (batch: B, error: unknown) => Promise<void>;
    /** Remove successful entries after ACK. Safe only for a one-group queue. */
    deleteAcked?: boolean;
    /** Optional exact count of entries removed after terminal acknowledgement. */
    deletedCounter?: CounterName;
    writeBatch: (batch: B) => Promise<void>;
    counters: DrainCounters;
    drainTuning: {
        batchSize: number;
        /** Bounded micro-batch delay after the first entry arrives. */
        batchWindowMs?: number;
        blockMs: number;
        retryMs: number;
        poisonDeliveries: number;
        /** Batches of different ordering keys written at once (default 1). */
        writeConcurrency?: number;
        /** Read and coalesce the next delivery while this one writes. */
        prefetch?: boolean;
    };
    redisTuning: {leaderRenewMs: number; leaderLeaseMs: number};
    logger: CategoryLogger;
}

/** What createStreamDrainer hands back: one running drain loop. */
export interface StreamDrain {
    processBatch(stream: ProcessStream, entries: StreamEntry[]): Promise<void>;
    start(): void;
    stop(): Promise<void>;
}

/** What the drain loop changes while it runs. */
export interface DrainState {
    stopped: boolean;
    done: Promise<void> | undefined;
    // Keys with an older entry still pending on this consumer. Newer entries
    // for them stay pending too; replayPending writes all of them in order.
    blockedKeys: Set<string>;
    // id -> deliveries that only held it back unwritten; they are not failed attempts.
    heldDeliveries: Map<string, number>;
}

/** One drain loop's settings and state, passed to its helper functions. */
export interface DrainContext<B> {
    config: StreamDrainerConfig<B> & {leaderGate: LeaderGate};
    state: DrainState;
    io: DrainIoContract;
}

/** The names a drain loop reads and acks under. */
export type DrainNames = Pick<
    StreamDrainerConfig<unknown>,
    'name' | 'group' | 'consumer'
>;

/** The stream calls of one drain loop; every call that names the consumer group is behind it. */
export interface DrainIoContract {
    /** True when the entries were also deleted. */
    ack(
        names: DrainNames,
        stream: ProcessStream,
        ids: string[],
        deleteAcked: boolean | undefined
    ): Promise<boolean>;
    pendingCounts(
        names: DrainNames,
        stream: ProcessStream,
        ids: string[]
    ): Promise<Map<string, number>>;
    readNext(
        names: DrainNames,
        stream: DrainStream,
        count: number,
        blockMs: number
    ): Promise<StreamEntry[]>;
    readPending(
        names: DrainNames,
        stream: DrainStream,
        count: number,
        startId: string
    ): Promise<PendingPage>;
    claimIdle(
        names: DrainNames,
        stream: DrainStream,
        minIdleMs: number,
        count: number
    ): Promise<StreamEntry[]>;
    awaitReady(
        names: DrainNames,
        stream: DrainStream,
        retryMs: number,
        isStopped: () => boolean
    ): Promise<void>;
    /** True when the group was missing and has been recreated. */
    heal(
        names: DrainNames,
        stream: DrainStream,
        err: unknown
    ): Promise<boolean>;
}
