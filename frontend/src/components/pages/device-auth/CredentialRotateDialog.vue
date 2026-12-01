<template>
    <Modal :visible="visible" :persistent="busy" @close="emit('close')">
        <template #title>Rotate credentials</template>
        <div class="credential-form flex flex-col">
            <template v-if="!result">
                <p>Generate and apply new passwords for {{ count }} selected device(s). Failed rotations stay flagged in the list.</p>
                <Checkbox v-model="includeFlagged" :disabled="busy" label="Include previously-failed devices" />
            </template>
            <template v-else>
                <p>New passwords for {{ result.results.length }} device(s). Download the list before closing.</p>
                <PasswordResultList :rows="result.results" />
            </template>
            <p v-if="busy" role="status">Rotating credentials…</p>
        </div>
        <template #footer>
            <ModalFooter>
                <template #secondary><Button type="blue-hollow" :disabled="busy" @click="emit('close')">Close</Button></template>
                <template #primary><Button v-if="!result" type="green" :disabled="busy || count === 0" @click="emit('rotate')">Rotate {{ count }}</Button></template>
            </ModalFooter>
        </template>
    </Modal>
</template>
<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import Checkbox from '@/components/core/Checkbox.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Modal from '@/components/modals/Modal.vue';

import PasswordResultList from './PasswordResultList.vue';

defineProps<{
    visible: boolean;
    busy: boolean;
    count: number;
    result: {
        results: Array<{deviceId: string; pushId: number; password: string}>;
    } | null;
}>();
const includeFlagged = defineModel<boolean>('includeFlagged', {required: true});
const emit = defineEmits<{close: []; rotate: []}>();
</script>
<style scoped>
.credential-form {
    gap: var(--gap-md);
    color: var(--color-text-secondary);
}
</style>
