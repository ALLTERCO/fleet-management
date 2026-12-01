// The slot behind the Redis waiting list; the Nest provider is the same instance.

import {RedisWaitingFactory} from '../redisWaitingFactory.service';

import type {RedisWaiting} from '../redisWaiting.service';

const slot: {instance?: RedisWaiting} = {};

/** The Redis waiting list; created on first use so callers before boot and tests still work. */
export function redisWaiting(): RedisWaiting {
    slot.instance ??= RedisWaitingFactory.create();
    return slot.instance;
}
