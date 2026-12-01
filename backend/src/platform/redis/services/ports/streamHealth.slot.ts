// The slot behind the stream health monitor for plain readers such as the metrics exporter; the Redis module fills it when Nest builds the provider.

/** The StreamHealthMonitor as the slot holds it; ../../types/redisSlots.types.ts fills in its members, so this file does not import the class. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by the module augmentation in ../../types/redisSlots.types.ts
export interface StreamHealthMonitorSlot {}

const slot: {instance?: StreamHealthMonitorSlot} = {};

export function setStreamHealth(
    instance: StreamHealthMonitorSlot | undefined
): void {
    slot.instance = instance;
}

/** The stream health monitor; throws while unset (before Nest built it). */
export function readyStreamHealth(): StreamHealthMonitorSlot {
    if (!slot.instance) {
        throw new Error('stream_health_not_ready');
    }
    return slot.instance;
}
