<template>
    <Modal :visible="visible" @close="emit('close')">
        <template #title>Reveal password</template>
        <div class="credential-form flex flex-col">
            <p>The reason for revealing this password is recorded in the audit log.</p>
            <FormField label="Device"><Input :model-value="deviceId" disabled /></FormField>
            <FormField label="Justification" :error="error"><Input v-model="justification" placeholder="e.g. on-site service call" :disabled="busy || !!result" /></FormField>
            <p v-if="busy" role="status">Loading password…</p>
            <SecretReveal v-if="result" :token="result" warning="This reveal is logged for audit." copy-label="Copy password" @copy="emit('copy')" />
        </div>
        <template #footer>
            <ModalFooter>
                <template #secondary><Button type="blue-hollow" @click="emit('close')">Close</Button></template>
                <template #primary><Button v-if="!result" type="blue" :disabled="busy" @click="emit('reveal')">Reveal</Button></template>
            </ModalFooter>
        </template>
    </Modal>
</template>
<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import FormField from '@/components/core/FormField.vue';
import Input from '@/components/core/Input.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import SecretReveal from '@/components/core/SecretReveal.vue';
import Modal from '@/components/modals/Modal.vue';

defineProps<{
    visible: boolean;
    busy: boolean;
    deviceId: string;
    error: string;
    result: string | null;
}>();
const justification = defineModel<string>('justification', {required: true});
const emit = defineEmits<{close: []; reveal: []; copy: []}>();
</script>
<style scoped>
.credential-form {
    gap: var(--gap-md);
    color: var(--color-text-secondary);
}
</style>
