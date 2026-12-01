<template>
    <Modal :visible="visible" :persistent="busy" compact tall @close="emit('close')">
        <template #title>New certificate</template>
        <fieldset class="cert-modal" :disabled="busy">
            <ViewToggle
                v-model="certTab"
                :options="CERT_TAB_OPTIONS"
                class="cert-modal__switch"
            />
            <div v-if="certTab === 'import'" class="cert-form flex flex-col">
            <FormField label="Name" :error="errors.name">
                <Input v-model="importName" placeholder="e.g. Internal CA 2026" />
            </FormField>
            <FormField label="What are you importing?">
                <Dropdown
                    :options="importKindLabels"
                    :default="KIND.labelOf(importKind)"
                    @selected="(label: string) => (importKind = KIND.keyOf(label))"
                />
                <p class="cert-kind-desc">{{ importKindDesc }}</p>
            </FormField>
            <FormField
                label="Certificate"
                :error="errors.pem"
                hint="Paste the certificate, or upload a file."
            >
                <div class="cert-upload-row flex items-center flex-wrap">
                    <FileUploadField
                        accept=".pem,.crt,.cer,.txt,application/x-pem-file,application/x-x509-ca-cert"
                        upload-label="Upload file"
                        :show-delete="false"
                        @upload="emit('certificate-file', $event)"
                    />
                    <span v-if="certFileName" class="cert-upload-name">
                        <i class="fas fa-file" /> {{ certFileName }}
                    </span>
                </div>
                <Textarea
                    v-model="pem"
                    class="cert-textarea"
                    spellcheck="false"
                    placeholder="-----BEGIN CERTIFICATE-----"
                />
            </FormField>
            <FormField
                v-if="needsPrivateKey"
                label="Private key"
                :error="errors.privateKey"
                hint="Unencrypted key only."
            >
                <div class="cert-upload-row flex items-center flex-wrap">
                    <FileUploadField
                        accept=".pem,.key,.txt,application/x-pem-file"
                        upload-label="Upload key file"
                        :show-delete="false"
                        @upload="emit('key-file', $event)"
                    />
                    <span v-if="keyFileName" class="cert-upload-name">
                        <i class="fas fa-file" /> {{ keyFileName }}
                    </span>
                </div>
                <Textarea
                    v-model="privateKeyPem"
                    class="cert-textarea"
                    spellcheck="false"
                    placeholder="-----BEGIN PRIVATE KEY-----"
                />
            </FormField>
            </div>
            <div v-if="certTab === 'issue'" class="cert-form flex flex-col">
            <template v-if="!issueResult">
                <p class="cert-form-hint">
                    Signs a certificate for one Shelly device.
                </p>
                <FormField label="Device" :error="issueErrors.shellyId">
                    <DeviceIdField v-model="deviceId" />
                </FormField>
                <FormField label="Validity (days)" :error="issueErrors.validityDays">
                    <Input
                        v-model.number="validityDays"
                        type="number"
                        :min="1"
                        :max="maxValidityDays"
                    />
                </FormField>
                <FormField label="Name (optional)">
                    <Input
                        v-model="issueName"
                        placeholder="Defaults to 'Device cert — <shellyId>'"
                    />
                </FormField>
            </template>
            <template v-if="issueResult">
                <div class="cert-issued">
                    <div class="cert-issued__head">
                        <i class="fas fa-circle-check cert-issued__icon" />
                        Certificate issued
                    </div>
                    <dl class="cert-issued__grid grid">
                        <div><dt>Name</dt><dd>{{ issueResult.name }}</dd></div>
                        <div><dt>Valid</dt><dd>{{ resultValidity }}</dd></div>
                    </dl>
                    <p class="cert-form-hint">
                        Download the PEM now, or find it any time from the
                        certificate's details.
                    </p>
                </div>
            </template>
            </div>
        </fieldset>
        <template #footer>
            <ModalFooter>
                <template #secondary>
                    <Button v-if="certTab === 'issue' && issueResult" type="blue-hollow" @click="emit('download')">Download PEM</Button>
                    <Button v-else type="blue-hollow" :disabled="busy" @click="emit('close')">Cancel</Button>
                </template>
                <template #primary>
                    <Button v-if="certTab === 'issue' && issueResult" type="green" @click="emit('close')">Done</Button>
                    <Button v-else-if="certTab === 'import'" type="green" :disabled="busy" @click="emit('import')">{{ busy ? 'Importing…' : 'Import' }}</Button>
                    <Button v-else type="green" :disabled="busy" @click="emit('issue')">{{ busy ? 'Issuing…' : 'Issue' }}</Button>
                </template>
            </ModalFooter>
        </template>
    </Modal>
</template>

<script setup lang="ts">
import {computed} from 'vue';

import {
    CERTIFICATE_KIND_LABELS,
    type CertificateKind,
    type CertificateResponse
} from '@api/certificate';
import Button from '@/components/core/Button.vue';
import DeviceIdField from '@/components/core/DeviceIdField.vue';
import Dropdown from '@/components/core/Dropdown.vue';
import FileUploadField from '@/components/core/FileUploadField.vue';
import FormField from '@/components/core/FormField.vue';
import Input from '@/components/core/Input.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Textarea from '@/components/core/Textarea.vue';
import ViewToggle from '@/components/core/ViewToggle.vue';
import Modal from '@/components/modals/Modal.vue';
import {useEnumLabels} from '@/composables/useEnumLabels';
import {
    certKindNeedsPrivateKey,
    IMPORT_CERT_KIND_INFO,
    IMPORT_CERT_KINDS
} from '@/helpers/certificateKinds';

defineProps<{
    visible: boolean;
    busy: boolean;
    errors: {name: string; pem: string; privateKey: string};
    issueErrors: {shellyId: string; validityDays: string};
    maxValidityDays: number;
    certFileName: string;
    keyFileName: string;
    issueResult: CertificateResponse | null;
    resultValidity: string;
}>();
const certTab = defineModel<'issue' | 'import'>('tab', {required: true});
const importName = defineModel<string>('importName', {required: true});
const importKind = defineModel<CertificateKind>('importKind', {required: true});
const pem = defineModel<string>('pem', {required: true});
const privateKeyPem = defineModel<string>('privateKeyPem', {required: true});
const deviceId = defineModel<string>('deviceId', {required: true});
const validityDays = defineModel<number>('validityDays', {required: true});
const issueName = defineModel<string>('issueName', {required: true});
const emit = defineEmits<{
    close: [];
    import: [];
    issue: [];
    download: [];
    'certificate-file': [event: Event];
    'key-file': [event: Event];
}>();
const CERT_TAB_OPTIONS: {value: 'issue' | 'import'; label: string}[] = [
    {value: 'issue', label: 'Issue'},
    {value: 'import', label: 'Import'}
];
const KIND = useEnumLabels<CertificateKind>(CERTIFICATE_KIND_LABELS, 'other');
const importKindLabels = computed(() =>
    IMPORT_CERT_KINDS.map((k) => KIND.labelOf(k))
);
const importKindDesc = computed(
    () => IMPORT_CERT_KIND_INFO[importKind.value] ?? ''
);
const needsPrivateKey = computed(() =>
    certKindNeedsPrivateKey(importKind.value)
);
</script>
<style scoped>
.cert-modal {
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
}
.cert-modal__switch {
    margin-bottom: var(--space-4);
}
.cert-form {
    gap: var(--space-5);
    min-width: 0;
}
.cert-kind-desc,
.cert-form-hint {
    color: var(--color-text-secondary);
    font-size: var(--type-body);
}
.cert-textarea {
    min-height: calc(var(--touch-target-min) * 3);
    font-family: var(--font-mono);
}
.cert-upload-row {
    gap: var(--space-3);
    margin-bottom: var(--space-2);
}
.cert-upload-name {
    color: var(--color-text-secondary);
    overflow-wrap: anywhere;
}
.cert-issued__head {
    font-weight: var(--font-semibold);
    margin-bottom: var(--space-3);
}
.cert-issued__icon {
    color: var(--color-success-text);
}
.cert-issued__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-4);
    margin-bottom: var(--space-3);
}
.cert-issued__grid dt {
    color: var(--color-text-secondary);
}
.cert-issued__grid dd {
    overflow-wrap: anywhere;
}
</style>
