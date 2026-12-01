<template>
    <section class="br-section flex flex-col">
        <div v-if="privacy" class="br-form grid">
            <label>
                Terms of service
                <input v-model="privacy.tosLink" type="url" />
            </label>
            <label>
                Privacy link
                <input v-model="privacy.privacyLink" type="url" />
            </label>
            <label>
                Help link
                <input v-model="privacy.helpLink" type="url" />
            </label>
            <label>
                Support email
                <input v-model="privacy.supportEmail" type="email" />
            </label>
            <div class="br-actions flex flex-wrap">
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
        </div>
        <FormFeedback :feedback="feedback" />
    </section>
</template>

<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';

// Privacy mirrors the ZITADEL proto shape — links + support email.
// Optional fields stay optional, so all bindings null-safe via `?`.
export interface PrivacyPolicyForm {
    tosLink?: string;
    privacyLink?: string;
    helpLink?: string;
    supportEmail?: string;
}

defineProps<{
    privacy: PrivacyPolicyForm | null;
    busy: boolean;
    feedback?: Feedback;
}>();

defineEmits<{save: []; reset: []}>();
</script>
