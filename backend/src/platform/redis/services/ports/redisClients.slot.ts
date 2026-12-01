// The slot behind the shared Redis clients for plain functions; RedisInfra fills it at boot, specs fill it through the ForTests setters.

/** The RedisClients as the slot holds it; ../../types/redisSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/redisSlots.types.ts
export interface RedisClientsSlot {}

const slot: {clients?: RedisClientsSlot} = {};

export function setRedisClients(clients: RedisClientsSlot | undefined): void {
    slot.clients = clients;
}

/** The shared clients, or undefined while unset. */
export function peekRedisClients(): RedisClientsSlot | undefined {
    return slot.clients;
}
