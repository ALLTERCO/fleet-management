<template>
    <section class="br-section flex flex-col">
        <h3 class="br-section-title">Email template</h3>
        <div class="br-actions flex flex-wrap">
            <Button
                type="blue-hollow"

                :disabled="busy"
                @click="$emit('load')"
            >
                Load
            </Button>
            <span v-if="isDefault" class="br-msg-hint">
                Default template
            </span>
        </div>
        <RichTextEditor
            v-if="templateModel !== null"
            v-model="templateModel"
            :tokens="ZITADEL_EMAIL_TOKENS"
            placeholder="Paste your email template HTML…"
        />
        <div v-if="templateModel !== null" class="br-actions flex flex-wrap">
            <Button
                type="green"

                :disabled="busy || empty"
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
import RichTextEditor from '@/components/core/RichTextEditor.vue';
import {ZITADEL_EMAIL_TOKENS} from '@/helpers/zitadelEmailTokens';

defineProps<{
    isDefault: boolean;
    empty: boolean;
    busy: boolean;
    feedback?: Feedback;
}>();

// Tiptap binds to the string|null directly so the parent's mailTemplate
// ref hydrates through the v-model on first load.
const templateModel = defineModel<string | null>('template', {required: true});

defineEmits<{load: []; save: []; reset: []}>();
</script>
