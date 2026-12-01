<template>
    <Modal :visible="visible" :persistent="uploading" compact @close="emit('close')">
        <template #title>Upload plugin</template>
        <div class="plugin-upload flex flex-col" :aria-busy="uploading">
            <div class="plugin-upload__file flex items-center">
                <i class="fas fa-file-zipper plugin-upload__icon" aria-hidden="true" />
                <div class="plugin-upload__identity"><p class="plugin-upload__name">{{ fileName }}</p><p class="plugin-upload__size">{{ formatBytes(fileSize) }}</p></div>
            </div>
            <Button type="blue-hollow" class="plugin-upload__change" :disabled="uploading" @click="emit('change')">Change file</Button>
            <p v-if="reading" role="status">Reading file…</p>
            <p v-if="uploading" role="status">Uploading plugin…</p>
            <p v-if="error" role="alert" class="plugin-upload__error">{{ error }}</p>
        </div>
        <template #footer>
            <ModalFooter>
                <template #secondary>
                    <Button type="blue-hollow" :disabled="uploading" @click="emit('close')">Cancel</Button>
                </template>
                <template #primary>
                    <Button type="blue" aria-label="Upload plugin" :loading="uploading" :disabled="!canUpload || uploading || reading" @click="emit('upload')">Upload</Button>
                </template>
            </ModalFooter>
        </template>
    </Modal>
</template>

<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Modal from '@/components/modals/Modal.vue';
import {formatBytes} from '@/helpers/format';

defineProps<{
    visible: boolean;
    fileName: string;
    fileSize: number;
    uploading: boolean;
    reading?: boolean;
    canUpload: boolean;
    error: string;
}>();
const emit = defineEmits<{close: []; upload: []; change: []}>();
</script>

<style scoped>
.plugin-upload {
    gap: var(--gap-sm);
}
.plugin-upload__name {
    font-weight: var(--font-semibold);
    overflow-wrap: anywhere;
}
.plugin-upload__size {
    color: var(--color-text-secondary);
}
.plugin-upload__error {
    color: var(--color-danger-text);
}
.plugin-upload__file {
    gap: var(--space-4);
}
.plugin-upload__identity {
    min-width: 0;
}
.plugin-upload__icon {
    color: var(--color-text-secondary);
    font-size: var(--type-subheading);
}
.plugin-upload__change {
    align-self: flex-start;
}
</style>
