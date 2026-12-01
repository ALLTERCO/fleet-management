<template>
    <PageTemplate title="User Groups" :tabs="tabs" fill>
        <div class="ug-layout">
            <h2 class="sr-only">User Groups</h2>

            <div class="ug-panel">
                <div class="ug-panel__head">
                    <div class="search-pill ug-search">
                        <i class="fas fa-search search-pill__icon" />
                        <input
                            v-model.trim="search"
                            type="text"
                            class="search-pill__input"
                            placeholder="Search groups…"
                            aria-label="Search"
                        />
                    </div>
                    <Button v-if="canCreateGroup" type="green" narrow title="New group" aria-label="New group" @click="openCreate">
                        <i class="fas fa-plus" />
                    </Button>
                </div>

                <DataList
                    :rows="filtered"
                    :columns="columns"
                    row-key="id"
                    :loading="store.loading"
                    empty-message="No user groups yet."
                >
                    <template #cell-actions="{row}">
                        <button
                            type="button"
                            class="ug-action-btn"
                            :title="`Members of ${row.name}`"
                            @click="openMembers(row)"
                        >
                            <i class="fas fa-users" />
                        </button>
                        <button
                            type="button"
                            class="ug-action-btn"
                            :title="`Personas attached to ${row.name}`"
                            @click="openAssignments(row)"
                        >
                            <i class="fas fa-id-badge" />
                        </button>
                        <button
                            type="button"
                            v-if="canUpdateGroup"
                            class="ug-action-btn"
                            :title="`Edit ${row.name}`"
                            :aria-label="`Edit ${row.name}`"
                            @click="openEdit(row)"
                        >
                            <i class="fas fa-pen" />
                        </button>
                        <button
                            type="button"
                            v-if="canDeleteGroup"
                            class="ug-action-btn ug-action-btn--danger"
                            :title="`Delete ${row.name}`"
                            :aria-label="`Delete ${row.name}`"
                            @click="confirmDelete(row)"
                        >
                            <i class="fas fa-trash" />
                        </button>
                    </template>
                </DataList>
            </div>
        </div>

        <template #modals>
            <UserGroupEditDialog
                :visible="modalVisible" :editing="!!editingId" :saving="saving" :error="errors.name"
                v-model:name="form.name" v-model:description="form.description"
                @close="closeModal" @save="save"
            />
            <UserGroupMembersDialog
                :visible="membersVisible" :group-name="membersTargetName" :members="currentMembers"
                :users="canReadDirectory ? usersStore.users : []" :loading="membersLoading" :busy="memberBusy"
                :can-add="canAddMember" :can-remove="canRemoveMember" :can-read-directory="canReadDirectory"
                :directory-loading="usersStore.loading" :directory-error="usersStore.fetchError"
                @close="closeMembers" @add="addMember" @remove="removeMember" @retry="loadDirectory"
            />

            <!-- Assignments Modal -->
            <Modal
                :visible="assignmentsVisible"
                wide
                @close="assignmentsVisible = false"
            >
                <template #title>
                    Personas — {{ assignmentsTargetName }}
                </template>
                <AssignmentsPanel
                    v-if="assignmentsTargetId"
                    subject-type="user_group"
                    :subject-id="assignmentsTargetId"
                />
            </Modal>

            <ConfirmationModal ref="deleteRef">
                <template #title>
                    <h3>Delete group "{{ deleteTargetName }}"?</h3>
                </template>
                <template #subText>
                    <p class="ug-hint">
                        Refused if any assignment still references it.
                    </p>
                </template>
            </ConfirmationModal>
        </template>
    </PageTemplate>
</template>

<script setup lang="ts">
import {
    type ComponentPublicInstance,
    type ComputedRef,
    computed,
    inject,
    onBeforeUnmount,
    onMounted,
    reactive,
    ref
} from 'vue';

import Button from '@/components/core/Button.vue';
import DataList, {type DataColumn} from '@/components/core/DataList.vue';
import PageTemplate from '@/components/core/PageTemplate.vue';
import ConfirmationModal from '@/components/modals/ConfirmationModal.vue';
import Modal from '@/components/modals/Modal.vue';
import UserGroupEditDialog from '@/components/pages/settings/UserGroupEditDialog.vue';
import UserGroupMembersDialog from '@/components/pages/settings/UserGroupMembersDialog.vue';
import AssignmentsPanel from '@/components/panels/AssignmentsPanel.vue';
import {useRpcPermissions} from '@/helpers/rpcPermissions';
import {useToastStore} from '@/stores/toast';
import {
    type UserGroupResponse,
    useUserGroupsStore
} from '@/stores/userGroups';
import {useUsersStore} from '@/stores/users';

import type {RouteTab} from '@/types/page-template';

const tabs = inject<ComputedRef<RouteTab[]>>(
    'settingsTabs',
    computed(() => [])
);

const store = useUserGroupsStore();
const usersStore = useUsersStore();
let active = true;
onBeforeUnmount(() => {active = false;});
const toast = useToastStore();
const rpc = useRpcPermissions();
const canReadDirectory = computed(() => rpc.canCall('User.ListZitadelUsers'));
const canCreateGroup = computed(() => rpc.canCall('user_group.create'));
const canUpdateGroup = computed(() => rpc.canCall('user_group.update'));
const canDeleteGroup = computed(() => rpc.canCall('user_group.delete'));
const canAddMember = computed(() => rpc.canCall('user_group.addmembers'));
const canRemoveMember = computed(() => rpc.canCall('user_group.removemembers'));

const search = ref('');
const groups = computed(() => Object.values(store.groups));
const filtered = computed(() => {
    const all = groups.value;
    if (!search.value) return all;
    const q = search.value.toLowerCase();
    return all.filter(
        (g) =>
            g.name.toLowerCase().includes(q) ||
            (g.description?.toLowerCase().includes(q) ?? false)
    );
});

const columns: DataColumn<UserGroupResponse>[] = [
    {key: 'name', label: 'Name', role: 'primary'},
    {
        key: 'description',
        label: 'Description',
        role: 'secondary',
        accessor: (g) => g.description || '—'
    },
    {key: 'member_count', label: 'Members', role: 'meta', align: 'center'},
    {key: 'actions', label: '', role: 'action', align: 'right'}
];

onMounted(() => {
    store.fetchAll();
});

const modalVisible = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const form = reactive({name: '', description: ''});
const errors = reactive({name: ''});

function resetForm() {
    form.name = '';
    form.description = '';
    errors.name = '';
}

function openCreate() {
    if (saving.value) return;
    resetForm();
    editingId.value = null;
    modalVisible.value = true;
}

function openEdit(g: UserGroupResponse) {
    if (saving.value) return;
    resetForm();
    editingId.value = g.id;
    form.name = g.name;
    form.description = g.description ?? '';
    modalVisible.value = true;
}

function closeModal() {
    if (saving.value) return;
    modalVisible.value = false;
    editingId.value = null;
}

async function save() {
    if (saving.value) return;
    errors.name = form.name.trim() ? '' : 'Name is required';
    if (errors.name) return;
    if (editingId.value ? !canUpdateGroup.value : !canCreateGroup.value) return;

    saving.value = true;
    try {
        if (editingId.value) {
            const ok = await store.update({
                id: editingId.value,
                name: form.name.trim(),
                description: form.description.trim() || undefined
            });
            if (ok && active) {
                toast.success('Group updated');
                modalVisible.value = false;
                editingId.value = null;
            }
        } else {
            const created = await store.create({
                name: form.name.trim(),
                description: form.description.trim() || undefined
            });
            if (created && active) {
                toast.success('Group created');
                modalVisible.value = false;
                editingId.value = null;
            }
        }
    } finally {
        saving.value = false;
    }
}

const membersVisible = ref(false);
const membersTargetId = ref<string | null>(null);
const membersTargetName = ref('');
const membersLoading = ref(false);
const memberBusy = ref(false);
let membersRequest = 0;
const currentMembers = computed(() => membersTargetId.value ? store.members[membersTargetId.value] ?? [] : []);
function loadDirectory() { if (canReadDirectory.value) return usersStore.fetchUsers(); }
function closeMembers() {
    if (memberBusy.value) return;
    membersVisible.value = false;
    membersRequest++;
}
async function openMembers(g: UserGroupResponse) {
    if (memberBusy.value) return;
    const request = ++membersRequest;
    membersTargetId.value = g.id;
    membersTargetName.value = g.name;
    membersVisible.value = true;
    membersLoading.value = true;
    void loadDirectory();
    try { await store.fetchMembers(g.id); }
    finally { if (active && request === membersRequest) membersLoading.value = false; }
}
async function addMember(ids: string[]) {
    const uniqueIds = [...new Set(ids.map(id => id.trim()).filter(Boolean))];
    if (!canAddMember.value || memberBusy.value || !membersTargetId.value || !uniqueIds.length) return;
    if (canReadDirectory.value && uniqueIds.some(id => !usersStore.users.some(u => u.userId === id))) return;
    memberBusy.value = true;
    try {
        const ok = await store.addMembers(membersTargetId.value, uniqueIds);
        if (ok && active) toast.success(uniqueIds.length === 1 ? 'Member added' : 'Members added');
    } finally { memberBusy.value = false; }
}
async function removeMember(id: string) {
    if (!canRemoveMember.value || memberBusy.value || !membersTargetId.value) return;
    memberBusy.value = true;
    try {
        const ok = await store.removeMembers(membersTargetId.value, [id]);
        if (ok && active) toast.success('Member removed');
    } finally { memberBusy.value = false; }
}

const assignmentsVisible = ref(false);
const assignmentsTargetId = ref<string | null>(null);
const assignmentsTargetName = ref('');

function openAssignments(g: UserGroupResponse) {
    assignmentsTargetId.value = g.id;
    assignmentsTargetName.value = g.name;
    assignmentsVisible.value = true;
}

type ConfirmationModalHandle = ComponentPublicInstance & {
    storeAction: (action: () => Promise<unknown>) => void;
};
const deleteRef = ref<ConfirmationModalHandle | null>(null);
const deleteTargetName = ref('');

function confirmDelete(g: UserGroupResponse) {
    if (!canDeleteGroup.value) return;
    deleteTargetName.value = g.name;
    deleteRef.value?.storeAction(async () => {
        const ok = await store.remove(g.id);
        if (ok) toast.success('Group deleted');
    });
}
</script>

<style scoped>
.ug-layout {
    display: flex;
    flex-direction: column;
    gap: var(--gap-sm);
    padding-top: var(--gap-sm);
}
/* Same panel language as the Users page — head row with the search
   centered and the action on the right, no title header. */
.ug-panel {
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-lg);
    background-color: var(--color-surface-1);
    overflow: hidden;
}
.ug-panel__head {
    display: flex;
    align-items: center;
    padding: var(--gap-xs) var(--gap-sm);
    min-height: var(--touch-target-min);
    border-bottom: 1px solid var(--color-border-default);
    background-color: var(--color-surface-2);
}
.ug-search {
    margin: 0 auto;
    max-width: 240px;
    min-width: 140px;
}
.ug-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--touch-target-min);
    height: var(--touch-target-min);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-primary-text);
    background: transparent;
    cursor: pointer;
    transition: background-color var(--duration-fast);
}
.ug-action-btn:hover:not(:disabled) {
    background-color: var(--color-primary-subtle);
}
.ug-action-btn:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
}
.ug-action-btn--danger {
    color: var(--color-danger-text);
}
.ug-action-btn--danger:hover:not(:disabled) {
    background-color: var(--color-danger-subtle);
}
.ug-hint {
    color: var(--color-text-quaternary);
    font-size: var(--type-caption);
}
</style>
