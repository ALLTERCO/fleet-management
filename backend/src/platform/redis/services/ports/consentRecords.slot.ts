// The slot behind the consent record reader; the Nest provider is the same instance.

import {RedisConsentRecordsFactory} from '../redisConsentRecordsFactory.service';

import type {RedisConsentRecords} from '../redisConsentRecords.service';

const slot: {instance?: RedisConsentRecords} = {};

/** The consent record reader; created on first use so callers before boot and tests still work. */
export function consentRecords(): RedisConsentRecords {
    slot.instance ??= RedisConsentRecordsFactory.create();
    return slot.instance;
}
