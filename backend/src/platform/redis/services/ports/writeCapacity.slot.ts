// The slot behind the Redis write bound; the Nest provider is the same instance.

import {RedisWriteCapacityFactory} from '../redisWriteCapacityFactory.service';

import type {RedisWriteCapacity} from '../redisWriteCapacity.service';

const slot: {instance?: RedisWriteCapacity} = {};

/** The Redis write bound; created on first use so callers before boot and tests still work. */
export function redisWriteCapacity(): RedisWriteCapacity {
    slot.instance ??= RedisWriteCapacityFactory.create();
    return slot.instance;
}
