<template>
    <Modal :visible="visible" :persistent="busy" @close="emit('close')">
        <template #title>Push certificate to devices</template>
        <div class="cert-form flex flex-col">
            <p v-if="pushTarget" class="cert-form-hint">
                Pushing <strong>{{ pushTarget.name }}</strong>
                (slot compat: {{ (pushTarget.slot_compat ?? []).join(', ') || '—' }}).
            </p>
            <FormField label="Slot" :error="pushErrors.slot">
                <Dropdown :disabled="busy || started"
                    :options="availableSlots"
                    :default="slot"
                    @selected="(s) => (slot = s as CertificateSlot)"
                />
            </FormField>
            <FormField
                label="Device IDs (one per line)"
                :error="pushErrors.deviceIds"
                hint="Push fans out to these specific shellyIDs."
            >
                <Textarea :disabled="busy || started"
                    v-model="deviceIds"
                    class="cert-textarea"
                    spellcheck="false"
                    placeholder="shellyplus1pm-aabbccddeeff"
                />
            </FormField>
            <p v-if="started && !pushProgress && !busy" role="status">Push started. Refresh to check its status.</p>
            <div v-if="pushProgress" class="cert-push-progress">
                <p class="cert-form-hint">
                    Job <code>{{ pushProgress.job.id }}</code> —
                    {{ pushProgress.job.status }} ({{ appliedCount }}/{{ pushProgress.rows.length }})
                </p>
                <ul class="cert-push-rows flex flex-col">
                    <li
                        v-for="r in pushProgress.rows"
                        :key="r.id"
                        :class="`cert-push-row cert-push-row--${r.status}`"
                    >
                        <span class="cert-push-row__device">{{ r.device_id }}</span>
                        <span class="cert-push-row__status">{{ r.status }}</span>
                        <span v-if="r.last_error" class="cert-push-row__error">
                            {{ r.last_error }}
                        </span>
                    </li>
                </ul>
            </div>
        </div>
        <template #footer>
            <ModalFooter>
                <template #secondary><Button type="blue-hollow" :disabled="busy" @click="emit('close')">Close</Button></template>
                <template #primary><Button type="blue" :disabled="busy || pushProgress?.job?.status === 'done'" @click="emit('submit')">{{ busy ? 'Working…' : started ? 'Refresh' : 'Start push' }}</Button></template>
            </ModalFooter>
        </template>
    </Modal>
</template>

<script setup lang="ts">
import {computed} from 'vue';

import Button from '@/components/core/Button.vue';
import Dropdown from '@/components/core/Dropdown.vue';
import FormField from '@/components/core/FormField.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Textarea from '@/components/core/Textarea.vue';
import Modal from '@/components/modals/Modal.vue';

import type {
    CertificateJobResponse,
    CertificatePushRow,
    CertificateResponse,
    CertificateSlot
} from '@api/certificate';

const props = defineProps<{
    visible: boolean;
    busy: boolean;
    started: boolean;
    pushTarget: CertificateResponse | null;
    pushErrors: {slot: string; deviceIds: string};
    pushProgress: {
        job: CertificateJobResponse;
        rows: CertificatePushRow[];
    } | null;
}>();
const slot = defineModel<CertificateSlot | ''>('slot', {required: true});
const deviceIds = defineModel<string>('deviceIds', {required: true});
const emit = defineEmits<{close: []; submit: []}>();
const availableSlots = computed(() => props.pushTarget?.slot_compat ?? []);
const appliedCount = computed(
    () =>
        props.pushProgress?.rows.filter((row) => row.status === 'applied')
            .length ?? 0
);
</script>
<style scoped>
.cert-form {
    gap: var(--space-5);
    min-width: 0;
}
.cert-form-hint {
    color: var(--color-text-secondary);
}
.cert-textarea {
    min-height: calc(var(--touch-target-min) * 3);
    font-family: var(--font-mono);
}
.cert-push-progress {
    padding: var(--space-3);
    background: var(--color-surface-2);
    border-radius: var(--radius-sm);
}
.cert-push-rows {
    list-style: none;
    padding: 0;
    margin: var(--space-2) 0 0;
    gap: var(--space-2);
}
.cert-push-row {
    gap: var(--space-2);
    padding: var(--space-2);
    background: var(--color-surface-1);
}
.cert-push-row__device {
    overflow-wrap: anywhere;
}
.cert-push-row__status {
    color: var(--color-text-secondary);
}
.cert-push-row--applied .cert-push-row__status {
    color: var(--color-success-text);
}
.cert-push-row--failed .cert-push-row__status,
.cert-push-row__error {
    color: var(--color-danger-text);
}
</style>
