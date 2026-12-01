<template>
    <Modal :visible="visible" :persistent="saving" @close="emit('cancel')">
        <template #title>Change country</template>
        <div class="country-review flex flex-col" :aria-busy="saving">
            <div>
                <p class="country-review__label">Country</p>
                <p class="country-review__change flex items-center">
                    <span>{{ currentCountry }}</span>
                    <span aria-hidden="true">→</span>
                    <span class="sr-only">to</span>
                    <strong>{{ nextCountry }}</strong>
                </p>
            </div>
            <div v-if="rows.length">
                <Checkbox
                    v-model="includeRegionalSettings"
                    :disabled="saving"
                    label="Also update regional settings"
                />
                <p v-if="!includeRegionalSettings" class="country-review__hint">
                    Currency, units and date format stay the same.
                </p>
                <table v-else class="country-review__table">
                    <caption class="sr-only">Regional settings that will change</caption>
                    <thead>
                        <tr>
                            <th scope="col">Setting</th>
                            <th scope="col">Current</th>
                            <th scope="col">New</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="change in rows" :key="change.key" :data-field="change.key">
                            <th scope="row">{{ change.label }}</th>
                            <td data-current>
                                <span class="country-review__column-label" aria-hidden="true">Current</span>
                                <span data-value>{{ change.current }}</span>
                            </td>
                            <td data-next>
                                <span class="country-review__column-label" aria-hidden="true">New</span>
                                <span data-value>{{ change.next }}</span>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p v-else class="country-review__hint">Regional settings stay the same.</p>
            <p v-if="error" role="alert" class="country-review__error">{{ error }}</p>
        </div>
        <template #footer>
            <ModalFooter>
                <template #secondary>
                    <Button
                        type="blue-hollow"
                        :disabled="saving"
                        data-action="cancel-country"
                        @click="emit('cancel')"
                    >Cancel</Button>
                </template>
                <template #primary>
                    <Button
                        type="green"
                        :loading="saving"
                        :disabled="!canEdit"
                        data-action="save-country"
                        @click="emit('save')"
                    >
                        {{ includeRegionalSettings && rows.length ? 'Save changes' : 'Save country' }}
                    </Button>
                </template>
            </ModalFooter>
        </template>
    </Modal>
</template>

<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import Checkbox from '@/components/core/Checkbox.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Modal from '@/components/modals/Modal.vue';

interface CountryReviewRow {
    key: string;
    label: string;
    current: string;
    next: string;
}

defineProps<{
    visible: boolean;
    saving: boolean;
    canEdit: boolean;
    currentCountry: string;
    nextCountry: string;
    rows: readonly CountryReviewRow[];
    error: string;
}>();

const includeRegionalSettings = defineModel<boolean>('includeRegionalSettings', {
    required: true
});
const emit = defineEmits<{
    save: [];
    cancel: [];
}>();
</script>

<style scoped>
.country-review {
    gap: var(--gap-lg);
    font-size: var(--type-body);
    color: var(--color-text-primary);
}
.country-review__label, .country-review__hint {
    color: var(--color-text-secondary);
    font-size: var(--type-body);
}
.country-review__change {
    gap: var(--gap-sm);
    margin-top: var(--gap-xs);
}
.country-review__change strong {
    font-weight: var(--font-semibold);
}
.country-review__table {
    width: 100%;
    table-layout: fixed;
    margin-top: var(--gap-sm);
    border-collapse: collapse;
    text-align: left;
}
.country-review__table th, .country-review__table td {
    padding: var(--gap-sm) var(--gap-xs);
    border-bottom: 1px solid var(--color-border-default);
    vertical-align: top;
    overflow-wrap: anywhere;
}
.country-review__table th {
    font-weight: var(--font-medium);
}
.country-review__table thead, .country-review__table [data-current] {
    color: var(--color-text-secondary);
}
.country-review__table [data-next] {
    font-weight: var(--font-semibold);
}
.country-review__column-label {
    display: none;
}
@media (max-width: 40rem) {
    .country-review__table thead {
        position: absolute;
        clip-path: inset(50%);
    }
    .country-review__table tbody {
        display: block;
    }
    .country-review__table tbody tr {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .country-review__table tbody th {
        grid-column: 1 / -1;
        padding-bottom: 0;
        border-bottom: 0;
    }
    .country-review__column-label {
        display: block;
        margin-bottom: var(--gap-2xs);
        color: var(--color-text-secondary);
        font-weight: var(--font-normal);
    }
}
.country-review__error {
    color: var(--color-danger-text);
    padding: var(--gap-sm);
}
</style>
