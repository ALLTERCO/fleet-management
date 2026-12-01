<template>
    <Modal :visible="visible" :persistent="saving" compact @close="emit('close')">
        <template #title>{{ editing ? 'Edit group' : 'Create group' }}</template>
        <form class="group-edit flex flex-col" @submit.prevent="emit('save')">
            <FormField label="Name" :error="error">
                <Input v-model="name" placeholder="Building operators" required :disabled="saving" />
            </FormField>
            <FormField label="Description (optional)">
                <Input v-model="description" :disabled="saving" />
            </FormField>
        </form>
        <template #footer>
            <ModalFooter>
                <template #secondary><Button type="blue-hollow" :disabled="saving" @click="emit('close')">Cancel</Button></template>
                <template #primary><Button type="green" :disabled="saving || !name.trim()" @click="emit('save')">{{ saving ? 'Saving…' : editing ? 'Save' : 'Create group' }}</Button></template>
            </ModalFooter>
        </template>
    </Modal>
</template>
<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import FormField from '@/components/core/FormField.vue';
import Input from '@/components/core/Input.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Modal from '@/components/modals/Modal.vue';

defineProps<{
    visible: boolean;
    editing: boolean;
    saving: boolean;
    error: string;
}>();
const name = defineModel<string>('name', {required: true});
const description = defineModel<string>('description', {required: true});
const emit = defineEmits<{close: []; save: []}>();
</script>
<style scoped>
.group-edit {
    gap: var(--gap-md);
}
</style>
