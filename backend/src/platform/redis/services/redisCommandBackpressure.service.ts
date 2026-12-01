// Entry points for the Redis write bound; the lane counts live in RedisWriteCapacity.

import * as Observability from '../../observability/Observability';
import {RedisWriteBackpressureError} from '../types/redisCommandBackpressure.types';
import {redisWriteCapacity} from './ports/writeCapacity.slot';

import type {Redis} from 'ioredis';
import type {RedisCommandName} from '../types/redisCommandBackpressure.types';

export {
    RedisQueueIntrospectionError,
    RedisWriteBackpressureError
} from '../types/redisCommandBackpressure.types';

export function isRedisWriteBackpressureError(
    err: unknown
): err is RedisWriteBackpressureError {
    return err instanceof RedisWriteBackpressureError;
}

// A refusal at the write limit is counted by the capacity gate, not as a Redis error.
export function countRedisCommandError(
    command: RedisCommandName,
    err: unknown
): void {
    if (isRedisWriteBackpressureError(err)) return;
    Observability.incrementLabeledCounter('redis_cmd_errors_total', {command});
}

export function pendingRedisCommands(client: Redis): number {
    return redisWriteCapacity().pending(client);
}

/** Run one Redis write chain under its lane's concurrency bound; see RedisWriteCapacity. */
export function runWithRedisWriteCapacity<T>(
    client: Redis,
    maximum: number,
    lane: string,
    write: () => Promise<T>
): Promise<T> {
    return redisWriteCapacity().run(client, maximum, lane, write);
}
