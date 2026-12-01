// The slot behind the Redis adapter log; the Nest provider is the same instance.

import {RedisAdapterLogFactory} from '../redisAdapterLogFactory.service';

import type {RedisAdapterLog} from '../redisAdapterLog.service';

const slot: {instance?: RedisAdapterLog} = {};

/** The Redis adapter log; created on first use so callers before boot and tests still work. */
export function redisAdapterLog(): RedisAdapterLog {
    slot.instance ??= RedisAdapterLogFactory.create();
    return slot.instance;
}
