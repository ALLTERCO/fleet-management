// The slot behind the consumer setup for plain functions; the Nest provider is the same instance.

import {RedisConsumerSetupFactory} from '../redisConsumerSetupFactory.service';

import type {RedisConsumerSetup} from '../redisConsumerSetup.service';

const slot: {instance?: RedisConsumerSetup} = {};

/** The stream consumer setup; created on first use so callers before boot and tests still work. */
export function consumerSetup(): RedisConsumerSetup {
    slot.instance ??= RedisConsumerSetupFactory.create();
    return slot.instance;
}
