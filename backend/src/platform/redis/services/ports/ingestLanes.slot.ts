// The slot behind the device-ingest lane registry for plain functions; the Redis module fills it when Nest builds the provider.
import type {RedisIngestLanes} from '../redisIngestLanes.service';

const slot: {instance?: RedisIngestLanes} = {};

export function setIngestLanes(instance: RedisIngestLanes | undefined): void {
    slot.instance = instance;
}

/** The lane registry; throws while unset (before Nest built it). */
export function readyIngestLanes(): RedisIngestLanes {
    if (!slot.instance) {
        throw new Error('ingest_lanes_not_ready');
    }
    return slot.instance;
}
