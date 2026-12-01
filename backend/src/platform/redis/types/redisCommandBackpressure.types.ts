export type RedisCommandQueueName = 'commandQueue' | 'offlineQueue';

// Every Redis command name a counted error can come from.
export type RedisCommandName =
    | 'append'
    | 'appendIfBelowCap'
    | 'appendEachIfBelowCap'
    | 'appendIfBelowCapAndAdvanceHighWater'
    | 'appendGroupsWithinByteBudget'
    | 'appendAndCountTrim'
    | 'refreshTtl'
    | 'ensureGroup'
    | 'setGroupId'
    | 'rangeAfter'
    | 'rangeFromStart'
    | 'deleteEntries'
    | 'readPending'
    | 'readGroup'
    | 'ack'
    | 'ackAndDelete'
    | 'pendingSummary'
    | 'pendingDeliveryCounts'
    | 'autoclaim'
    | 'publish';

export class RedisQueueIntrospectionError extends Error {
    readonly queue: RedisCommandQueueName;

    constructor(queue: RedisCommandQueueName) {
        super(
            `Redis write backpressure cannot inspect ioredis ${queue}; ` +
                'the installed ioredis version is incompatible'
        );
        this.name = 'RedisQueueIntrospectionError';
        this.queue = queue;
    }
}

export class RedisWriteBackpressureError extends Error {
    readonly pending: number;
    readonly maximum: number;
    readonly lane: string;

    constructor(lane: string, pending: number, maximum: number) {
        super(
            `Redis write backpressure lane=${lane} pending=${pending} maximum=${maximum}`
        );
        this.name = 'RedisWriteBackpressureError';
        this.lane = lane;
        this.pending = pending;
        this.maximum = maximum;
    }
}
