<template>
    <Modal :visible="visible" @close="!busy && $emit('close')">
        <template #title>{{ editingKey ? 'Edit Configuration' : 'Create Configuration' }}</template>
        <template #default>
            <ConfigurationEditor :model-value="config" :catalog="catalog" :loading="loading" :catalog-error="catalogError" :disabled="busy" :issues="issues" show-mode-toggle @update:model-value="value => $emit('update:config', value)" @valid="value => $emit('valid', value)" @retry="$emit('retry')" />
            <div v-if="error" class="cfg-error" role="alert"><p>{{ error }}</p><Button type="blue-hollow" :disabled="busy" @click="$emit('reload')">Reload saved profile</Button></div>
        </template>
        <template #footer>
            <div class="flex items-center justify-end gap-3">
                <Button type="blue-hollow" :disabled="busy" @click="$emit('close')">Cancel</Button>
                <Button type="green" :disabled="busy || loading || !!catalogError || !valid" @click="editingKey ? $emit('save') : $emit('create')">{{ busy ? 'Saving...' : editingKey ? 'Save' : 'Create' }}</Button>
            </div>
        </template>
    </Modal>
</template>

<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import ConfigurationEditor from '@/components/core/ConfigurationEditor.vue';
import Modal from '@/components/modals/Modal.vue';

import type {ConfigurationCatalogComponent, ConfigurationValidationResult} from '@api/device';

defineProps<{
    visible: boolean;
    editingKey: string | null;
    catalog: readonly ConfigurationCatalogComponent[];
    config: Record<string, unknown>;
    busy: boolean;
    valid: boolean;
    loading: boolean;
    catalogError: string;
    error: string;
    issues: ConfigurationValidationResult['issues'];
}>();
defineEmits<{
    close: [];
    save: [];
    create: [];
    'update:config': [value: Record<string, unknown>];
    valid: [value: boolean];
    retry: [];
    reload: [];
}>();
</script>

<style scoped>
.cfg-error { color: var(--color-input-error); margin-top: var(--space-3); }
</style>
