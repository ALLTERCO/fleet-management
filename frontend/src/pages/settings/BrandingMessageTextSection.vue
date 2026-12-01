<template>
    <section class="br-section flex flex-col">
        <h3 class="br-section-title">Email & SMS text</h3>
        <div class="br-form grid">
            <label>
                Type
                <select v-model="typeModel" :disabled="busy">
                    <option v-for="item in MESSAGE_TEXT_TYPES" :key="item.value" :value="item.value">
                        {{ item.label }}
                    </option>
                </select>
            </label>
            <label>
                Language
                <input
                    v-model="languageModel"
                    :disabled="busy"
                    type="text"
                    placeholder="en"
                />
            </label>
            <Button
                type="blue-hollow"

                :disabled="busy"
                @click="$emit('load')"
            >
                Load
            </Button>
        </div>

        <!-- Structured form per ZITADEL message_text fields. Placeholders
             below each field list Go-template vars ZITADEL substitutes
             when sending the email. -->
        <div v-if="loaded" class="br-msg-form flex flex-col">
            <label
                v-for="field in fields"
                :key="field.key"
                class="br-msg-field flex flex-col"
            >
                <span class="br-msg-label">{{ field.label }}</span>
                <textarea
                    v-if="field.multiline"
                    v-model="draftModel[field.key]"
                    class="br-textarea"
                    rows="6"
                ></textarea>
                <input
                    v-else
                    v-model="draftModel[field.key]"
                    type="text"
                    class="br-msg-input"
                />
                <span
                    v-if="field.placeholders.length"
                    class="br-msg-hint"
                >
                    Variables: {{ field.placeholders.join(', ') }}
                </span>
            </label>
        </div>

        <p class="br-msg-foot-hint">
            Blank fields use ZITADEL defaults.
        </p>
        <div v-if="loaded" class="br-actions flex flex-wrap">
            <Button
                type="green"

                :disabled="busy"
                @click="$emit('save')"
            >
                Save
            </Button>
            <Button
                type="blue-hollow"

                :disabled="busy"
                @click="$emit('reset')"
            >
                Restore defaults
            </Button>
        </div>
        <FormFeedback :feedback="feedback" />
    </section>
</template>

<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';
import {MESSAGE_TEXT_TYPES, type MessageTextField} from '@/helpers/zitadelMessageText';

defineProps<{
    fields: readonly MessageTextField[];
    loaded: boolean;
    busy: boolean;
    feedback?: Feedback;
}>();

const typeModel = defineModel<string>('type', {required: true});
const languageModel = defineModel<string>('language', {required: true});
const draftModel = defineModel<Record<string, string>>('draft', {required: true});

defineEmits<{load: []; save: []; reset: []}>();
</script>
