<template>
    <section class="br-section flex flex-col" aria-label="ZITADEL organization">
        <div class="brp__org flex flex-wrap items-end">
            <FormField label="ZITADEL organization ID" class="brp__org-field">
                <Input v-model="orgId" :disabled="busy" placeholder="ZITADEL organization id" autocomplete="off" />
            </FormField>
            <Button type="blue-hollow" :disabled="busy || !orgId.trim()" :loading="busy" @click="$emit('load')">Load</Button>
        </div>
        <FormFeedback :feedback="feedback" />
    </section>
</template>
<script setup lang="ts">
import Button from '@/components/core/Button.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';
import FormField from '@/components/core/FormField.vue';
import Input from '@/components/core/Input.vue';

defineProps<{busy: boolean; feedback?: Feedback}>();
const orgId = defineModel<string>('orgId', {required: true});
defineEmits<{load: []}>();
</script>
