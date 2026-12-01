<template>
    <section class="br-section flex flex-col">
        <div class="br-form grid">
            <label>
                Language
                <select v-model="languageChoice" :disabled="busy">
                    <option v-for="language in languages" :key="language.code" :value="language.code">{{ language.label }}</option>
                    <option value="custom">Other language</option>
                </select>
            </label>
            <label v-if="languageChoice === 'custom'">
                Language code
                <input v-model="languageModel" :disabled="busy" placeholder="fr-CH" />
            </label>
            <Button type="blue-hollow" :disabled="busy || !validLanguage" @click="$emit('load')">Load</Button>
        </div>
        <template v-if="loaded">
            <div v-if="groups.length" class="br-form grid">
                <label>
                    Screen
                    <select v-model="selectedGroup" :disabled="busy">
                        <option v-for="group in groups" :key="group" :value="group">{{ group ? translationLabel(group) : 'General' }}</option>
                    </select>
                </label>
            </div>
            <div v-if="parsed" class="br-msg-form flex flex-col">
                <label v-for="field in visibleFields" :key="JSON.stringify(field.path)" class="br-msg-field flex flex-col">
                    <span class="br-msg-label">{{ field.label }}</span>
                    <textarea class="br-textarea br-translation-input" :value="field.value" :disabled="busy" rows="2" @input="edit(field.path, $event)"></textarea>
                </label>
                <p v-if="!fields.length" class="br-hint">No text returned for this language.</p>
            </div>
            <details class="br-options">
                <summary>Advanced: JSON</summary>
                <textarea v-model="rawModel" aria-label="Login translations JSON" :disabled="busy" class="br-textarea" rows="10" spellcheck="false"></textarea>
            </details>
            <p v-if="!parsed" class="br-error" role="alert">Enter a JSON object in Advanced to continue.</p>
            <div class="br-actions flex flex-wrap">
                <Button type="green" :disabled="busy || !parsed" @click="$emit('save')">Save</Button>
                <Button type="blue-hollow" :disabled="busy" @click="$emit('reset')">Restore defaults</Button>
            </div>
        </template>
        <FormFeedback :feedback="feedback" />
    </section>
</template>

<script setup lang="ts">
import {computed, ref, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';
import {
    LOGIN_LANGUAGES,
    loginTextFields,
    parseLoginText,
    translationLabel,
    updateLoginText
} from '@/helpers/zitadelLoginText';

defineProps<{loaded: boolean; busy: boolean; feedback?: Feedback}>();
const languageModel = defineModel<string>('language', {required: true});
const rawModel = defineModel<string>('raw', {required: true});
defineEmits<{load: []; save: []; reset: []}>();
const customLanguage = ref(false);
const names = new Intl.DisplayNames(['en'], {type: 'language'});
const languages = LOGIN_LANGUAGES.map((code) => ({
    code,
    label: names.of(code) ?? code
}));
const languageChoice = computed({
    get: () =>
        customLanguage.value || !LOGIN_LANGUAGES.includes(languageModel.value)
            ? 'custom'
            : languageModel.value,
    set: (value: string) => {
        customLanguage.value = value === 'custom';
        if (value !== 'custom') languageModel.value = value;
    }
});
const validLanguage = computed(() =>
    /^[a-zA-Z-]{2,10}$/.test(languageModel.value)
);
const parsed = computed(() => parseLoginText(rawModel.value));
const fields = computed(() => loginTextFields(parsed.value ?? {}));
const groups = computed(() => [
    ...new Set(fields.value.map((field) => field.group))
]);
const selectedGroup = ref('');
watch(
    groups,
    (values) => {
        if (!values.includes(selectedGroup.value))
            selectedGroup.value = values[0] ?? '';
    },
    {immediate: true}
);
const visibleFields = computed(() =>
    fields.value.filter((field) => field.group === selectedGroup.value)
);
function edit(path: string[], event: Event) {
    rawModel.value = updateLoginText(
        rawModel.value,
        path,
        (event.target as HTMLTextAreaElement).value
    );
}
</script>
