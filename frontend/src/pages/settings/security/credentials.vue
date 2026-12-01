<template>
    <PageTemplate
        fill
        v-model:search="search"
        title="Credentials"
        :count="credentialsCountLabel"
        :tabs="tabs"
        searchable
        search-placeholder="Search by device id…"
        filterable
        :has-active-filter="statusFilter !== ''"
        :filter-count="statusFilter === '' ? undefined : 1"
        @filter-click="filterVisible = true"
    >
        <template #toggles>
            <DeviceAuthSubTabs />
        </template>

        <template #actions>
            <Button
                type="green"
                narrow
                title="Set device password"
                aria-label="Set device password"
                @click="setPwOpen = true"
            >
                <i class="fas fa-plus" />
            </Button>
            <Button
                type="blue-hollow"
                narrow
                title="Rotate selected"
                aria-label="Rotate selected"
                @click="openRotate"
            >
                <i class="fas fa-rotate" />
            </Button>
        </template>

        <div class="cred-layout">
            <h2 class="sr-only">Credentials</h2>
            <DataList
                :rows="filtered"
                :columns="columns"
                row-key="device_id"
                :loading="store.loading"
                empty-message="No device credentials yet."
            >
                <template #cell-device_id="{row}">
                    <Checkbox
                        :model-value="selected.has(row.device_id)"
                        @update:model-value="() => toggleSelect(row.device_id)"
                    />
                    <span class="cred-device">{{ row.device_id }}</span>
                </template>
                <template #cell-rotated_at="{row}">
                    {{ formatTime(row.rotated_at) }}
                </template>
                <template #cell-status="{row}">
                    <span :class="`cred-status cred-status--${row.last_rotation_status}`">
                        {{ row.last_rotation_status }}
                    </span>
                </template>
                <template #cell-actions="{row}">
                    <button
                        type="button"
                        class="cred-action-btn cred-action-btn--reveal"
                        :title="`Reveal password for ${row.device_id}`"
                        @click="doReveal(row)"
                    >
                        <i class="fas fa-eye" />
                    </button>
                    <button
                        type="button"
                        class="cred-action-btn cred-action-btn--clear"
                        :title="`Clear auth on ${row.device_id}`"
                        @click="doClear(row)"
                    >
                        <i class="fas fa-ban" />
                    </button>
                </template>
            </DataList>
        </div>

        <template #modals>
            <CredentialRotateDialog
                :visible="rotateOpen" :busy="rotating" :count="selected.size" :result="rotateResult"
                v-model:include-flagged="includeFlagged" @close="closeRotate" @rotate="submitRotate"
            />
            <CredentialRevealDialog
                :visible="revealOpen" :busy="revealing" :device-id="revealDeviceId" :error="revealError" :result="revealResult"
                v-model:justification="revealJust" @close="closeReveal" @reveal="submitReveal" @copy="copyRevealed"
            />

            <ConfirmationModal ref="confirmModal" />

            <FilterModal
                :visible="filterVisible"
                title="Filter Credentials"
                match-label="credentials"
                :match-count="filtered.length"
                :sections="filterSections"
                :initial-state="currentFilterState"
                @close="filterVisible = false"
                @apply-generic="applyFilters"
            />

            <SetPasswordModal :visible="setPwOpen" @close="setPwOpen = false" />
        </template>
    </PageTemplate>
</template>

<script setup lang="ts">
import {
    type ComputedRef,
    computed,
    inject,
    onBeforeUnmount,
    onMounted,
    reactive,
    ref
} from 'vue';

import {
    CREDENTIAL_ROTATION_STATUS_LABELS,
    type CredentialRotationStatus,
    type DeviceCredentialResponse
} from '@api/credential';
import Button from '@/components/core/Button.vue';
import Checkbox from '@/components/core/Checkbox.vue';
import DataList, {type DataColumn} from '@/components/core/DataList.vue';
import FilterModal, {
    type FilterSection,
    type FilterState
} from '@/components/core/FilterModal.vue';
import PageTemplate from '@/components/core/PageTemplate.vue';
import ConfirmationModal from '@/components/modals/ConfirmationModal.vue';
import CredentialRevealDialog from '@/components/pages/device-auth/CredentialRevealDialog.vue';
import CredentialRotateDialog from '@/components/pages/device-auth/CredentialRotateDialog.vue';
import DeviceAuthSubTabs from '@/components/pages/device-auth/DeviceAuthSubTabs.vue';
import SetPasswordModal from '@/components/pages/device-auth/SetPasswordModal.vue';
import {copyText} from '@/helpers/clipboard';
import {formatTime} from '@/helpers/format';
import {useCredentialsStore} from '@/stores/credentials';
import {useToastStore} from '@/stores/toast';

import type {RouteTab} from '@/types/page-template';

type Status = '' | CredentialRotationStatus;

const STATUS_OPTIONS: Array<{key: Status; label: string}> = [
    {key: '', label: 'All statuses'},
    ...Object.entries(CREDENTIAL_ROTATION_STATUS_LABELS).map(
        ([key, label]) => ({key: key as Status, label})
    )
];

const tabs = inject<RouteTab[] | ComputedRef<RouteTab[]>>(
    'settingsTabs',
    [] as RouteTab[]
);
const store = useCredentialsStore();
const toast = useToastStore();

const setPwOpen = ref(false);
const search = ref('');
const statusFilter = ref<Status>('');
const selected = reactive(new Set<string>());
const filterVisible = ref(false);

const filterSections = computed<FilterSection[]>(() => [
    {
        key: 'status',
        label: 'Rotation Status',
        icon: 'fa-rotate',
        singleSelect: true,
        options: STATUS_OPTIONS.map((s) => ({key: s.key, label: s.label}))
    }
]);

const currentFilterState = computed<FilterState>(() => ({
    status: [statusFilter.value]
}));

function applyFilters(state: FilterState): void {
    statusFilter.value = (state.status?.[0] as Status) ?? '';
    filterVisible.value = false;
}

const credentials = computed(() => Object.values(store.credentials));
const credentialsCountLabel = computed(() => {
    const total = credentials.value.length;
    if (total === 0) return undefined;
    const word = total === 1 ? 'device' : 'devices';
    return `${total} ${word}`;
});
const filtered = computed(() => {
    let rows = credentials.value;
    if (statusFilter.value) {
        rows = rows.filter((r) => r.last_rotation_status === statusFilter.value);
    }
    if (search.value) {
        const q = search.value.toLowerCase();
        rows = rows.filter((r) => r.device_id.toLowerCase().includes(q));
    }
    return rows;
});

const columns: DataColumn[] = [
    {key: 'device_id', label: 'Device', role: 'primary'},
    {key: 'rotated_at', label: 'Last rotated'},
    {key: 'status', label: 'Status'},
    {key: 'actions', label: '', role: 'action', align: 'right'}
];

function toggleSelect(id: string): void {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
}


const rotateOpen = ref(false);
const rotating = ref(false);
const includeFlagged = ref(false);
const rotateResult = ref<{
    jobId: string;
    results: Array<{deviceId: string; pushId: number; password: string}>;
} | null>(null);

function openRotate(): void {
    if (rotating.value) return;
    rotateResult.value = null;
    includeFlagged.value = false;
    rotateOpen.value = true;
}

// Plaintext leaves state with the modal.
function closeRotate(): void {
    if (rotating.value) return;
    rotateOpen.value = false;
    rotateResult.value = null;
}

let active = true;
async function submitRotate(): Promise<void> {
    if (!rotateOpen.value || rotating.value || selected.size === 0) return;
    rotating.value = true;
    try {
        const result = await store.rotate({target: {deviceIds: Array.from(selected)}, includeFlagged: includeFlagged.value});
        if (active && rotateOpen.value && result) rotateResult.value = result;
    } finally { rotating.value = false; }
}

const revealOpen = ref(false);
const revealing = ref(false);
const revealJust = ref('');
const revealResult = ref<string | null>(null);
const revealDeviceId = ref('');
const revealError = ref('');
let revealRequest = 0;

function doReveal(row: DeviceCredentialResponse): void {
    revealRequest++;
    revealing.value = false;
    revealOpen.value = true;
    revealJust.value = '';
    revealResult.value = null;
    revealDeviceId.value = row.device_id;
    revealError.value = '';
}

// Plaintext leaves state with the modal.
function closeReveal(): void {
    revealRequest++;
    revealing.value = false;
    revealOpen.value = false;
    revealResult.value = null;
    revealJust.value = '';
}

async function copyRevealed(): Promise<void> {
    if (!revealResult.value) return;
    const ok = await copyText(revealResult.value);
    if (ok) toast.info('Password copied.');
    else toast.error('Could not copy — select and copy it manually.');
}

async function submitReveal(): Promise<void> {
    if (!revealOpen.value || revealing.value) return;
    revealError.value = '';
    if (!revealDeviceId.value) return;
    if (!revealJust.value.trim()) {
        revealError.value = 'Justification is required for the audit log.';
        return;
    }
    const request = ++revealRequest;
    revealing.value = true;
    try {
        const result = await store.reveal(revealDeviceId.value, revealJust.value.trim());
        if (active && revealOpen.value && request === revealRequest && result) revealResult.value = result.password;
    } finally {
        if (request === revealRequest) revealing.value = false;
    }
}

onBeforeUnmount(() => {
    active = false;
    revealRequest++;
    revealResult.value = null;
    rotateResult.value = null;
});

const confirmModal = ref<InstanceType<typeof ConfirmationModal> | null>(null);

function doClear(row: DeviceCredentialResponse): void {
    confirmModal.value?.storeAction(
        async () => {
            await store.clearAuth({target: {deviceIds: [row.device_id]}});
        },
        {
            title: 'Disable Web UI auth',
            message: `Disable Web UI auth on ${row.device_id}? The device will accept unauthenticated requests until you re-enable it.`,
            confirmLabel: 'Disable auth'
        }
    );
}

onMounted(() => {
    void store.fetchAll();
});
</script>

<style scoped>
.cred-layout {
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
}
.cred-device {
    margin-left: var(--space-2);
    font-family: var(--font-mono);
    font-size: var(--type-caption);
    color: var(--color-text-secondary);
}
.cred-status {
    text-transform: capitalize;
    font-size: var(--type-caption);
}
.cred-status--ok {
    color: var(--color-success-text);
}
.cred-status--failed {
    color: var(--color-danger-text);
}
.cred-status--unknown {
    color: var(--color-text-tertiary);
}
.cred-action-btn {
    background: transparent;
    border: none;
    color: var(--color-text-tertiary);
    cursor: pointer;
    padding: var(--space-2);
    transition: color var(--motion-hover);
}
.cred-action-btn--reveal:hover:not(:disabled) {
    color: var(--color-primary-text);
}
.cred-action-btn--clear:hover:not(:disabled) {
    color: var(--color-danger-text);
}



</style>
