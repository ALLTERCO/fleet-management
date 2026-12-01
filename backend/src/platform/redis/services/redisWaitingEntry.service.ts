// Entry points for the Redis waiting list; the set lives in RedisWaiting.

import {redisWaiting} from './ports/waiting.slot';

export function markRedisWaiting(feature: string, isWaiting: boolean): void {
    redisWaiting().mark(feature, isWaiting);
}

export function redisFeaturesWaiting(): string[] {
    return redisWaiting().features();
}
