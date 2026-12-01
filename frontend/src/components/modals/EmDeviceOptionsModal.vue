<template>
    <Modal :visible="visible" @close="close">
        <template #title>Select energy meters</template>
        <div class="meter-picker flex flex-col">
            <Input v-model="search" type="search" label="Search meters" label-hidden placeholder="Search name or device ID" clear />
            <div class="meter-picker__list flex flex-col">
                <div v-for="device in filteredDevices" :key="device.shellyID" class="meter-picker__row flex items-center">
                    <Checkbox :class="{'meter-picker__required-choice': device.shellyID === defaultDevice.shellyID}" :model-value="selectedIds.includes(device.shellyID)" :label="device.name" :hint="device.shellyID" :disabled="device.shellyID === defaultDevice.shellyID" @update:model-value="toggle(device.shellyID, $event)" />
                    <span v-if="device.shellyID === defaultDevice.shellyID" class="meter-picker__required">Required</span>
                </div>
                <p v-if="!filteredDevices.length" class="meter-picker__empty">{{ emDevices.length ? 'No matching meters.' : 'No energy meters available.' }}</p>
            </div>
        </div>
        <template #footer>
            <ModalFooter>
                <template #meta><span aria-live="polite">{{ selectedIds.length }} selected</span></template>
                <template #secondary><Button type="blue-hollow" @click="close">Cancel</Button></template>
                <template #primary><Button type="green" @click="save">Save</Button></template>
            </ModalFooter>
        </template>
    </Modal>
</template>
<script setup lang="ts">
import {computed, ref, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import Checkbox from '@/components/core/Checkbox.vue';
import Input from '@/components/core/Input.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Modal from '@/components/modals/Modal.vue';
import {getDeviceName, getLogo} from '@/helpers/device';
import {useDevicesStore} from '@/stores/devices';

interface EmDevice {
    shellyID: string;
    name: string;
    pictureUrl: string;
}
const emit = defineEmits<{'update:selected': [value: EmDevice[]]; close: []}>();
const props = defineProps<{
    visible: boolean;
    modelValue?: EmDevice[];
    defaultDevice: EmDevice;
}>();
const devicesStore = useDevicesStore();
const search = ref('');
const selectedIds = ref<string[]>([]);
const emDevices = computed<EmDevice[]>(() =>
    Object.values(devicesStore.devices)
        .filter((device) => device.shellyID?.toLowerCase().includes('em'))
        .map((device) => ({
            shellyID: device.shellyID,
            name: getDeviceName(device.info),
            pictureUrl: getLogo(device)
        }))
);
const filteredDevices = computed(() => {
    const query = search.value.trim().toLowerCase();
    return emDevices.value.filter((device) =>
        `${device.name} ${device.shellyID}`.toLowerCase().includes(query)
    );
});
watch(
    () => props.visible,
    (visible) => {
        if (!visible) return;
        search.value = '';
        selectedIds.value = [
            ...new Set(
                (props.modelValue ?? []).map((device) => device.shellyID)
            )
        ];
        includeDefault();
    },
    {immediate: true}
);
watch(() => [emDevices.value, props.defaultDevice.shellyID], includeDefault);
function includeDefault() {
    const id = props.defaultDevice.shellyID;
    if (
        props.visible &&
        emDevices.value.some((device) => device.shellyID === id) &&
        !selectedIds.value.includes(id)
    )
        selectedIds.value.push(id);
}
function toggle(id: string, selected: boolean) {
    if (id === props.defaultDevice.shellyID) return;
    selectedIds.value = selected
        ? [...new Set([...selectedIds.value, id])]
        : selectedIds.value.filter((value) => value !== id);
}
function save() {
    const available = new Map(
        [...(props.modelValue ?? []), ...emDevices.value].map((device) => [
            device.shellyID,
            device
        ])
    );
    emit(
        'update:selected',
        selectedIds.value.flatMap((id) => {
            const device = available.get(id);
            return device ? [{...device}] : [];
        })
    );
    close();
}
function close() {
    emit('close');
}
</script>
<style scoped>
.meter-picker {
    gap: var(--space-3);
}
.meter-picker__row {
    gap: var(--space-3);
    padding: var(--space-3) 0;
    border-bottom: var(--space-px) solid var(--color-border-subtle);
}
.meter-picker__row:last-child {
    border-bottom: 0;
}
.meter-picker__row > :first-child {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}
.meter-picker__required {
    color: var(--color-text-secondary);
    font-size: var(--type-caption);
}
.meter-picker__required-choice {
    opacity: 1;
    cursor: default;
}
.meter-picker__empty {
    padding: var(--space-4) 0;
    color: var(--color-text-secondary);
}
</style>
