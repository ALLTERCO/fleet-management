<template>
    <Modal :visible="visible" :persistent="busy" @close="emit('close')">
        <template #title>{{ adding ? 'Add members' : groupName }}</template>
        <div class="members flex flex-col">
            <p v-if="loading" role="status">Loading members…</p>
            <template v-else>
                <div v-if="!adding || canReadDirectory" ref="searchRegion">
                    <Input v-model="search" type="search" :label="adding ? 'Search users' : 'Search members'" label-hidden placeholder="Search name or email" :disabled="busy" clear />
                </div>
                <template v-if="canReadDirectory">
                    <p v-if="directoryLoading" role="status">Loading users…</p>
                    <div v-else-if="directoryError" class="members__error" role="alert">
                        <p>Could not load users.</p>
                        <Button type="blue-hollow" :disabled="busy" @click="emit('retry')">Try again</Button>
                    </div>
                </template>
                <template v-if="adding">
                    <div v-if="canReadDirectory" class="members__list flex flex-col">
                        <Checkbox v-for="user in filteredAvailable" :key="user.userId" :model-value="selectedIds.includes(user.userId)" :label="userName(user.userId)" :hint="user.email" :disabled="busy || directoryLoading || !!directoryError" @update:model-value="selectUser(user.userId, $event)" />
                        <p v-if="!directoryLoading && !directoryError && !filteredAvailable.length" class="members__hint">{{ available.length ? 'No matching users.' : 'All users are already members.' }}</p>
                    </div>
                    <FormField v-else label="User ID" hint="Users directory unavailable for your account."><Input v-model="manualId" :disabled="busy" /></FormField>
                </template>
                <ul v-else class="members__list flex flex-col">
                    <li v-for="id in filteredMembers" :key="id" class="members__row flex items-center">
                        <div class="members__identity"><p class="members__name">{{ userName(id) }}</p><p v-if="userEmail(id)" class="members__hint">{{ userEmail(id) }}</p></div>
                        <button v-if="canRemove" type="button" class="btn btn-ghost members__remove" :disabled="busy" :aria-label="`Remove ${userName(id)}`" @click="emit('remove', id)">Remove</button>
                    </li>
                    <li v-if="!filteredMembers.length" class="members__hint">{{ members.length ? 'No matching members.' : 'No members yet.' }}</li>
                </ul>
            </template>
        </div>
        <template v-if="adding || canAdd" #footer>
            <ModalFooter>
                <template v-if="adding" #secondary>
                    <Button type="blue-hollow" :disabled="busy" @click="toggleAdding">Cancel</Button>
                </template>
                <template #primary>
                    <Button v-if="!adding" type="green" :disabled="busy || loading" @click="toggleAdding">Add members</Button>
                    <Button v-else-if="canAdd" type="green" :loading="busy" :disabled="busy || loading || !idsToAdd.length || (canReadDirectory && (directoryLoading || !!directoryError))" @click="submit">{{ idsToAdd.length ? `Add ${idsToAdd.length} ${idsToAdd.length === 1 ? 'member' : 'members'}` : 'Add members' }}</Button>
                </template>
            </ModalFooter>
        </template>
    </Modal>
</template>
<script setup lang="ts">
import {computed, nextTick, ref, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import Checkbox from '@/components/core/Checkbox.vue';
import FormField from '@/components/core/FormField.vue';
import Input from '@/components/core/Input.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Modal from '@/components/modals/Modal.vue';

import type {ZitadelUser} from '@/stores/users';

const props = defineProps<{
    visible: boolean;
    groupName: string;
    members: string[];
    users: ZitadelUser[];
    loading: boolean;
    busy: boolean;
    canAdd: boolean;
    canRemove: boolean;
    canReadDirectory: boolean;
    directoryLoading: boolean;
    directoryError: string;
}>();
const emit = defineEmits<{
    close: [];
    add: [ids: string[]];
    remove: [id: string];
    retry: [];
}>();
const adding = ref(false),
    search = ref(''),
    manualId = ref('');
const selectedIds = ref<string[]>([]);
const submitted = ref<string[]>([]);
const searchRegion = ref<HTMLElement>();
const available = computed(() =>
    props.users.filter((user) => !props.members.includes(user.userId))
);
const byId = computed(
    () => new Map(props.users.map((user) => [user.userId, user]))
);
function userName(id: string) {
    const user = props.canReadDirectory ? byId.value.get(id) : undefined;
    return (
        user?.displayName ||
        [user?.firstName, user?.lastName].filter(Boolean).join(' ') ||
        user?.userName ||
        id
    );
}
function userEmail(id: string) {
    return props.canReadDirectory ? byId.value.get(id)?.email : undefined;
}
function matches(id: string) {
    return `${userName(id)} ${userEmail(id) ?? ''}`
        .toLowerCase()
        .includes(search.value.trim().toLowerCase());
}
const filteredMembers = computed(() => props.members.filter(matches));
const filteredAvailable = computed(() =>
    available.value.filter((user) => matches(user.userId))
);
const idsToAdd = computed(() =>
    props.canReadDirectory
        ? selectedIds.value.filter((id) =>
              available.value.some((user) => user.userId === id)
          )
        : manualId.value.trim()
          ? [manualId.value.trim()]
          : []
);
function selectUser(id: string, selected: boolean) {
    if (props.busy) return;
    selectedIds.value = selected
        ? [...new Set([...selectedIds.value, id])]
        : selectedIds.value.filter((value) => value !== id);
}
async function toggleAdding() {
    if (props.busy) return;
    adding.value = !adding.value;
    search.value = '';
    selectedIds.value = [];
    manualId.value = '';
    await nextTick();
    searchRegion.value?.querySelector('input')?.focus();
}
function submit() {
    if (props.busy || !props.canAdd || !idsToAdd.value.length) return;
    submitted.value = [...idsToAdd.value];
    emit('add', [...idsToAdd.value]);
}
watch(
    () => props.busy,
    async (busy) => {
        if (busy || !submitted.value.length) return;
        if (submitted.value.every((id) => props.members.includes(id))) {
            adding.value = false;
            search.value = '';
            selectedIds.value = [];
            manualId.value = '';
            await nextTick();
            searchRegion.value?.querySelector('input')?.focus();
        }
        submitted.value = [];
    }
);
watch(
    () => props.visible,
    () => {
        adding.value = false;
        search.value = '';
        selectedIds.value = [];
        manualId.value = '';
        submitted.value = [];
    }
);
</script>
<style scoped>
.members {
    gap: var(--space-4);
}
.members__remove {
    min-height: var(--touch-target-min);
    flex-shrink: 0;
}
.members__list {
    list-style: none;
    padding: 0;
    margin: 0;
    gap: var(--space-3);
}
.members__row {
    gap: var(--space-3);
}
.members__identity {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
}
.members__name {
    color: var(--color-text-primary);
    font-weight: var(--font-medium);
}
.members__hint {
    color: var(--color-text-secondary);
    overflow-wrap: anywhere;
}
.members__error {
    color: var(--color-danger-text);
}
.members__list > label {
    width: 100%;
    overflow-wrap: anywhere;
}
</style>
