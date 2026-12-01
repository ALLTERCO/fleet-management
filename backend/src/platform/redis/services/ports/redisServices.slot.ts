// The slot behind the Redis port set for the plain port facades; installRedisServices fills it at boot, and an empty slot means the null set.

/** The RedisServices as the slot holds it; ../../types/redisSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/redisSlots.types.ts
export interface RedisServicesSlot {}

const slot: {services?: RedisServicesSlot} = {};

export function setRedisServices(
    services: RedisServicesSlot | undefined
): void {
    slot.services = services;
}

/** The installed port set, or undefined while unset. */
export function peekRedisServices(): RedisServicesSlot | undefined {
    return slot.services;
}
