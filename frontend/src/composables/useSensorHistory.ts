import {onScopeDispose, type Ref, ref, watch} from 'vue';

import {virtualDevices} from '@host/virtualDevices';
import {useDevicesStore} from '@/stores/devices';
import * as ws from '@/tools/websocket';

import type {SensorEventRow, SensorEventsResponse} from '@api/sensor';
import type {entity_t} from '@/types';

// Card-side read of the sensor history the backend already exposes:
// Sensor.Events (append-only state changes), the method the Environment
// dashboard calls.

// Slow poll; a live activation is caught through `isActive` instead.
const REFRESH_MS = 5 * 60 * 1000;

/**
 * Readings are stamped on the promoted BLU child device, not the gateway that
 * heard the broadcast — resolve the child by BLE address so a gateway-hosted
 * entity still finds its own history.
 */
function readingDeviceId(entity: entity_t): string | undefined {
    const addr = (entity.properties as {addr?: string})?.addr;
    if (!addr) return entity.source;
    for (const device of Object.values(useDevicesStore().devices)) {
        if (device.info?.bleAddress === addr) return device.shellyID;
    }
    return entity.source;
}

function virtualRole(entity: entity_t): {
    externalId: string;
    roleKey: string;
} | null {
    const roleKey = (entity.properties as {roleKey?: unknown} | undefined)
        ?.roleKey;
    if (
        typeof roleKey !== 'string' ||
        roleKey.length === 0 ||
        !entity.source?.startsWith('vdev_')
    ) {
        return null;
    }
    return {externalId: entity.source, roleKey};
}

// A device reports many sensors; `channel` is the component id that produced
// the row, which is the entity's own component id.
function onThisChannel(
    row: {channel: number | null},
    channel: number | undefined
): boolean {
    return row.channel == null || channel == null || row.channel === channel;
}

// Re-read on entity change and on a slow timer; both paths share one loader.
function pollWhileMounted(load: () => void, source: () => unknown) {
    watch(source, load, {immediate: true});
    const timer = window.setInterval(load, REFRESH_MS);
    onScopeDispose(() => window.clearInterval(timer));
}

/**
 * How many times this sensor went active since local midnight, from
 * `device_sensor.events` via Sensor.Events. Null until the first response.
 */
export function useSensorActivationsToday(
    entity: Ref<entity_t>,
    // Live state of the sensor — a fresh activation must show up now, not at
    // the next slow poll.
    isActive?: Ref<boolean>
): Ref<number | null> {
    const count = ref<number | null>(null);

    async function load() {
        const role = virtualRole(entity.value);
        if (role) {
            const midnight = new Date();
            midnight.setHours(0, 0, 0, 0);
            try {
                const res = await virtualDevices.history.readRole({
                    ...role,
                    from: midnight.toISOString(),
                    to: new Date().toISOString()
                });
                count.value = (res.items ?? []).filter(
                    (item) => Number(item.value) === 1
                ).length;
            } catch (err) {
                console.error('[sensor history] virtual activations:', err);
                count.value = null;
            }
            return;
        }
        const shellyID = readingDeviceId(entity.value);
        if (!shellyID) {
            count.value = null;
            return;
        }
        const channel = entity.value.properties?.id;
        const midnight = new Date();
        midnight.setHours(0, 0, 0, 0);
        try {
            const res = await ws.sendRPC<SensorEventsResponse>(
                'FLEET_MANAGER',
                'sensor.events',
                {
                    from: midnight.toISOString(),
                    to: new Date().toISOString(),
                    devices: [shellyID]
                }
            );
            // state 1 = the active edge (open / detected); the closing edge is 0.
            count.value = (res?.items ?? []).filter(
                (r: SensorEventRow) =>
                    r.state === 1 && onThisChannel(r, channel)
            ).length;
        } catch (err) {
            console.error('[sensor history] activations today:', err);
            count.value = null;
        }
    }

    pollWhileMounted(load, () => [entity.value.id, isActive?.value]);
    return count;
}
