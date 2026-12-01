<template>
    <section class="br-section flex flex-col">
        <h3 class="br-section-title">Domains</h3>
        <div v-if="policy" class="br-form grid">
            <label class="br-form-checkbox">
                <input
                    v-model="policy.userLoginMustBeDomain"
                    type="checkbox"
                />
                Require organization domain suffix
            </label>
            <label class="br-form-checkbox">
                <input
                    v-model="policy.validateOrgDomains"
                    type="checkbox"
                />
                Validate organization domains
            </label>
            <label class="br-form-checkbox">
                <input
                    v-model="policy.smtpSenderAddressMatchesInstanceDomain"
                    type="checkbox"
                />
                SMTP sender must match instance domain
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

export interface DomainPolicyForm {
    userLoginMustBeDomain?: boolean;
    validateOrgDomains?: boolean;
    smtpSenderAddressMatchesInstanceDomain?: boolean;
}

defineProps<{
    policy: DomainPolicyForm | null;
    busy: boolean;
    feedback?: Feedback;
}>();

defineEmits<{save: []; reset: []}>();
</script>
