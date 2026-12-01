<template>
    <section class="eb-controls" :aria-label="`${resolvedEntity.name} controls`">
        <!-- Entity-type template — events dispatched via registry -->
        <component
            :is="entityTemplate"
            v-if="entityTemplate && device?.online"
            :status="entityStatus"
            :settings="entitySettings"
            :can-execute="canExecute"
            v-bind="templateExtraProps"
            v-on="templateListeners"
        />

        <!-- Fallback: generic tags for types without a dedicated template -->
        <EntityWidget v-if="!entityTemplate" vertical :entity="resolvedEntity" />
    </section>
</template>

<script setup lang="ts">
import {computed, onMounted} from 'vue';

import EntityWidget from '@/components/widgets/EntityWidget.vue';
import {
    getEntityActions,
    getEntityExtraProps,
    getEntityTemplate
} from '@/config/entity-registry';
import {rpcErrorMessage} from '@/helpers/rpcError';
import {useAuthStore} from '@/stores/auth';
import {useDevicesStore} from '@/stores/devices';
import {useEntityStore} from '@/stores/entities';
import {useToastStore} from '@/stores/toast';
import {debugWarn} from '@/tools/debug';
import * as ws from '@/tools/websocket';

import type {entity_t} from '@/types';

const props = defineProps<{entity: entity_t}>();

const entityStore = useEntityStore();
const toastStore = useToastStore();
const deviceStore = useDevicesStore();
const authStore = useAuthStore();

// Read from the store so name and status changes stay reactive
const resolvedEntity = computed(
    () => entityStore.entities[props.entity.id] ?? props.entity
);

const device = computed(() => deviceStore.devices[resolvedEntity.value.source]);

const statusKey = computed(() => {
    if (resolvedEntity.value.properties.id != null) {
        return `${resolvedEntity.value.type}:${resolvedEntity.value.properties.id}`;
    }

    return resolvedEntity.value.type;
});

const entityStatus = computed(() => {
    const st = device.value?.status;
    if (!st) return undefined;
    // Embedded temperature: data lives inside the parent component's status
    const e = resolvedEntity.value;
    if (e.type === 'temperature' && e.properties.embeddedIn) {
        return st[e.properties.embeddedIn]?.temperature;
    }
    return deviceStore.statusOf(e.source, statusKey.value);
});

const canExecute = computed(() =>
    authStore.canExecuteDevice(resolvedEntity.value.source)
);

const deviceProfile = computed(
    () => resolvedEntity.value.properties.deviceProfile
);

const entityTemplate = computed(() =>
    getEntityTemplate(resolvedEntity.value.type, deviceProfile.value)
);

const entitySettings = computed(
    () =>
        device.value?.settings?.[
            `${resolvedEntity.value.type}:${resolvedEntity.value.properties.id}`
        ]
);

// Fetch full device data (including settings) — the initial list load
// uses toListJSON() which strips settings for performance.
onMounted(() => {
    void loadEntityDeviceDetails(resolvedEntity.value.source);
});

async function loadEntityDeviceDetails(shellyID: string): Promise<void> {
    try {
        const fullDevice = await ws.sendRPC('FLEET_MANAGER', 'device.Get', {
            shellyID
        });
        if (fullDevice) deviceStore.handleNewDevice(fullDevice as never);
    } catch (error) {
        debugWarn('Entity board full-device load failed', {
            shellyID,
            error
        });
    }
}

async function dispatchAction(call: {
    kind: 'entityAction';
    action: string;
    params?: Record<string, any>;
}) {
    try {
        await entityStore.invokeAction(
            resolvedEntity.value.id,
            call.action,
            call.params
        );
    } catch (error) {
        const msg = rpcErrorMessage(error);
        if (msg.includes('timeout')) {
            toastStore.error(`${call.action} timed out — device may be busy`);
        } else {
            toastStore.error(`${call.action} failed: ${msg}`);
        }
        debugWarn('Entity action failed', {action: call.action, error});
    }
}

/** Extra props — resolved with profile override, plus device-level data for profiles */
const templateExtraProps = computed(() => {
    const fn = getEntityExtraProps(
        resolvedEntity.value.type,
        deviceProfile.value
    );
    const base = fn?.(resolvedEntity.value) ?? {};

    // Profile-specific device-level data injection
    if (deviceProfile.value === 'dali' && device.value) {
        return {
            ...base,
            daliStatus: device.value.status?.dali,
            daliConfig: device.value.settings?.dali
        };
    }

    // Camera: inject storage status + camera zones from device
    if (resolvedEntity.value.type === 'camera' && device.value) {
        const zones: Array<{
            id: number;
            motion?: boolean;
            config?: Record<string, any>;
        }> = [];
        const st = device.value.status ?? {};
        const cfg = device.value.settings ?? {};
        for (const key of Object.keys(st)) {
            if (key.startsWith('camerazone:')) {
                const zoneId = Number(key.split(':')[1]);
                zones.push({id: zoneId, ...st[key], config: cfg[key]});
            }
        }
        return {
            ...base,
            storageStatus: st['storage:0'],
            cameraZones: zones
        };
    }

    return base;
});

/** Event listeners — resolved with profile override (profile actions merge on top) */
const templateListeners = computed(() => {
    const actions = getEntityActions(
        resolvedEntity.value.type,
        deviceProfile.value
    );
    if (!actions) return {};
    const listeners: Record<string, (...args: any[]) => void> = {};
    for (const [eventName, handler] of Object.entries(actions)) {
        listeners[eventName] = (...args: any[]) => {
            const call = handler(
                resolvedEntity.value.properties.id,
                entityStatus.value,
                ...args
            );
            void dispatchAction(call);
        };
    }
    return listeners;
});
</script>

<style scoped>
.eb-controls {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: var(--space-2);
}
</style>
