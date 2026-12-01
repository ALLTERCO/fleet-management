<template>
    <section class="br-section flex flex-col">
        <h3 class="br-section-title">Restrictions for all organizations</h3>
        <div v-if="restrictions" class="br-form grid">
            <label class="br-form-checkbox">
                <input
                    v-model="restrictions.disallowPublicOrgRegistration"
                    type="checkbox"
                />
                Disable public organization registration
            </label>
            <label>
                Allowed languages (blank allows all)
                <input
                    v-model="languagesModel"
                    type="text"
                    placeholder="en, de, bg"
                />
            </label>
            <Button
                type="green"

                :disabled="busy"
                @click="$emit('save')"
            >
                Save
            </Button>
        </div>
        <FormFeedback :feedback="feedback" />
    </section>
</template>

<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';

export interface RestrictionsPolicyForm {
    disallowPublicOrgRegistration?: boolean;
    allowedLanguages?: string[];
}

defineProps<{
    restrictions: RestrictionsPolicyForm | null;
    busy: boolean;
    feedback?: Feedback;
}>();

const languagesModel = defineModel<string>('languages', {required: true});

defineEmits<{save: []}>();
</script>
