// The slot behind the shared Pub/Sub dispatcher for plain functions; getSharedPubSub fills it on first use.

/** The RedisPubSub as the slot holds it; ../../types/redisSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/redisSlots.types.ts
export interface RedisPubSubSlot {}

const slot: {pubSub?: RedisPubSubSlot} = {};

export function setRedisPubSub(pubSub: RedisPubSubSlot | undefined): void {
    slot.pubSub = pubSub;
}

/** The shared dispatcher, or undefined while unset. */
export function peekRedisPubSub(): RedisPubSubSlot | undefined {
    return slot.pubSub;
}
