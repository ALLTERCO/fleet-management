<template>
    <PageTemplate
        title="Plugins"
        :tabs="tabs"
        v-model:search="pluginSearch"
        searchable
        search-placeholder="Search plugins…"
        :loading="loading && plugins.length === 0"
        :empty="plugins.length === 0 && !loading"
        empty-title="No plugins found"
        empty-sub="Plugins extend the features of Fleet Manager."
        :items="filteredPlugins"
        :page-size="50"
        pagination-mode="infinite"
        url-key="plugins"
        :item-key="pluginItemKey"
    >
        <template #actions>
            <input
                ref="fileInput"
                type="file"
                class="hidden"
                accept=".zip"
                aria-label="Upload plugin"
                @change="handleFileChange"
            />
            <Button v-if="canWrite" size="sm" type="blue" narrow :disabled="pluginActions.uploading" title="Upload plugin" aria-label="Upload plugin" @click="triggerFileInput">
                <i class="fas fa-upload" aria-hidden="true" />
            </Button>
            <Button
                size="sm"
                type="blue-hollow"
                narrow
                title="Refresh"
                aria-label="Refresh plugins"
                @click="refresh"
            >
                <i class="fas fa-sync-alt" aria-hidden="true" />
            </Button>
            <Button
                v-if="canWrite && !editMode && plugins.length > 0"
                type="blue-hollow"
                size="sm"
                narrow
                title="Edit mode"
                aria-label="Edit mode"
                @click="toggleEditMode"
            >
                <i class="fas fa-pen" aria-hidden="true" />
            </Button>
            <Button
                v-else-if="canWrite && editMode"
                type="blue-hollow"
                size="sm"
                narrow
                @click="toggleEditMode"
            >
                Exit edit mode
            </Button>
        </template>

        <template #item="{item}">
            <PluginWidget
                :plugin="item"
                :edit-mode="editMode"
                @toggle="refresh"
                @delete="onDeletePlugin"
            />
        </template>

        <template #modals>
            <PluginUploadDialog
                :visible="uploadModal.visible"
                :file-name="selectedFile?.name ?? ''"
                :file-size="selectedFile?.size ?? 0"
                :uploading="pluginActions.uploading"
                :reading="fileReading"
                :can-upload="canWrite && !!fileBase64"
                :error="pluginActions.uploadError"
                @close="closeUpload"
                @change="triggerFileInput"
                @upload="uploadClicked"
            />
            <ConfirmationModal ref="confirmModal" />
        </template>
    </PageTemplate>
</template>

<script setup lang="ts">
import {
    type ComputedRef,
    computed,
    inject,
    onBeforeUnmount,
    reactive,
    ref
} from 'vue';

import Button from '@/components/core/Button.vue';
import PageTemplate from '@/components/core/PageTemplate.vue';
import ConfirmationModal from '@/components/modals/ConfirmationModal.vue';
import PluginUploadDialog from '@/components/pages/settings/PluginUploadDialog.vue';
import PluginWidget from '@/components/widgets/PluginWidget.vue';
import useWsRpc from '@/composables/useWsRpc';
import {rpcErrorMessage} from '@/helpers/rpcError';
import {useRpcPermissions} from '@/helpers/rpcPermissions';
import {usePluginsStore} from '@/stores/plugins';
import {useToastStore} from '@/stores/toast';

import type {RouteTab} from '@/types/page-template';

const rpc = useRpcPermissions();
const pluginActions = usePluginsStore();
// Plugin install/remove deploys code into the FM process fleet-wide;
// gated to provider support on the backend so the UI must match.
const canWrite = computed(
    () => rpc.canCall('Plugin.Upload') && rpc.canCall('Plugin.Remove')
);

const tabs = inject<ComputedRef<RouteTab[]>>(
    'settingsTabs',
    computed(() => [])
);

interface PluginInfo {
    name: string;
    version: string;
    description: string;
}
interface FullPluginData {
    location: string;
    info: PluginInfo;
    config: {enable: boolean};
    actionButton: {enabled: boolean};
}
interface WidgetPluginData {
    location: string;
    info: PluginInfo;
    config: {enable: boolean};
}

const editMode = ref(false);
function toggleEditMode() {
    editMode.value = !editMode.value;
}

const {
    data: pluginsRaw,
    loading,
    refresh
} = useWsRpc<{items: (FullPluginData & {name: string})[]}>('Plugin.List');
const plugins = computed(() => pluginsRaw.value?.items ?? []);

const pluginSearch = ref('');
const filteredPlugins = computed(() => {
    const query = pluginSearch.value.trim().toLowerCase();
    if (!query) return plugins.value;
    return plugins.value.filter((p) =>
        p.info.name.toLowerCase().includes(query)
    );
});

function pluginItemKey(item: FullPluginData & {name: string}): string {
    return item.info.name;
}

const fileInput = ref<HTMLInputElement | null>(null);
const selectedFile = ref<File>();
const fileBase64 = ref<string>('');
const fileReading = ref(false);
const uploadModal = reactive({visible: false});

let active = true;
let reader: FileReader | null = null;
const triggerFileInput = () => {
    if (!pluginActions.uploading) fileInput.value?.click();
};
function closeUpload() {
    if (pluginActions.uploading) return;
    const previousReader = reader;
    reader = null;
    previousReader?.abort();
    fileReading.value = false;
    uploadModal.visible = false;
    selectedFile.value = undefined;
    fileBase64.value = '';
    pluginActions.uploadError = '';
    if (fileInput.value) fileInput.value.value = '';
}
function handleFileChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || pluginActions.uploading) return;
    selectedFile.value = file;
    fileBase64.value = '';
    pluginActions.uploadError = '';
    fileReading.value = true;
    uploadModal.visible = true;
    reader?.abort();
    const currentReader = new FileReader();
    reader = currentReader;
    currentReader.onload = () => {
        if (!active || reader !== currentReader) return;
        fileReading.value = false;
        fileBase64.value = (currentReader.result as string).replace(
            /^data:.*;base64,/,
            ''
        );
        uploadModal.visible = true;
    };
    currentReader.onerror = () => {
        if (active && reader === currentReader) {
            fileReading.value = false;
            pluginActions.uploadError = 'Could not read the selected file';
        }
    };
    currentReader.readAsDataURL(file);
}

const toast = useToastStore();
const confirmModal = ref<InstanceType<typeof ConfirmationModal> | null>(
    null
);

let postUploadRefreshTimer: ReturnType<typeof setTimeout> | undefined;
async function uploadClicked() {
    if (!canWrite.value || pluginActions.uploading || !fileBase64.value) return;
    const uploaded = await pluginActions.upload(fileBase64.value);
    if (!active || !uploaded) return;
    toast.success('Plugin uploaded');
    if (postUploadRefreshTimer !== undefined) {
        clearTimeout(postUploadRefreshTimer);
    }
    postUploadRefreshTimer = setTimeout(() => {
        postUploadRefreshTimer = undefined;
        refresh();
    }, 1000);
    closeUpload();
}

onBeforeUnmount(() => {
    active = false;
    reader?.abort();
    if (postUploadRefreshTimer !== undefined) {
        clearTimeout(postUploadRefreshTimer);
    }
});

function onDeletePlugin(plugin: WidgetPluginData) {
    if (!canWrite.value) return;
    confirmModal.value?.storeAction(
        async () => {
            try {
                await pluginActions.remove(plugin.info.name);
            } catch (err) {
                toast.error(rpcErrorMessage(err, 'Plugin delete failed'));
                return;
            }
            toast.success(`Plugin ${plugin.info.name} deleted`);
            refresh();
        },
        {
            title: 'Delete plugin',
            message: `${plugin.info.name} and its widgets disappear from every dashboard.`,
            confirmLabel: 'Delete'
        }
    );
}
</script>
