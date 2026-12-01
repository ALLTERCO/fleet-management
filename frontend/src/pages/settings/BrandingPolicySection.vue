<template>
    <section class="br-section flex flex-col">
        <div class="brp flex flex-col">
            <div v-if="branding" class="brp__form flex flex-col">
                <div class="brp__colors grid">
                    <ColorSwatchField
                        v-model="branding.primaryColor"
                        :disabled="busy"
                        label="Primary"
                    />
                    <ColorSwatchField
                        v-model="branding.backgroundColor"
                        :disabled="busy"
                        label="Background"
                    />
                    <ColorSwatchField
                        v-model="branding.warnColor"
                        :disabled="busy"
                        label="Warning"
                    />
                    <ColorSwatchField
                        v-model="branding.fontColor"
                        :disabled="busy"
                        label="Text"
                    />
                </div>

                <div class="brp__toggles flex flex-col">
                    <Checkbox
                        v-model="hideLoginNameSuffixModel"
                        :disabled="busy"
                        label="Hide login name suffix"
                    />
                    <Checkbox
                        v-model="disableWatermarkModel"
                        :disabled="busy"
                        label="Disable watermark"
                    />
                </div>

                <p class="br-hint" aria-live="polite">{{ draftState }}<span v-if="dirty">. Save your changes before activating.</span></p>
                <div class="brp__actions flex flex-wrap">
                    <Button
                        :type="dirty ? 'green' : 'blue-hollow'"
                        size="sm"
                        :disabled="busy || !dirty"
                        @click="$emit('save')"
                    >
                        Save draft
                    </Button>
                    <Button
                        :type="dirty ? 'blue-hollow' : 'green'"
                        size="sm"
                        :disabled="busy || dirty || !canActivate"
                        @click="$emit('activate')"
                    >
                        Activate
                    </Button>
                    <Button
                        type="blue-hollow"
                        size="sm"
                        :disabled="busy"
                        @click="$emit('reset')"
                    >
                        Restore defaults
                    </Button>
                </div>
            </div>
        </div>
        <FormFeedback :feedback="feedback" />
    </section>
</template>

<script setup lang="ts">
import {computed} from 'vue';

import Button from '@/components/core/Button.vue';
import Checkbox from '@/components/core/Checkbox.vue';
import ColorSwatchField from '@/components/core/ColorSwatchField.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';

export interface BrandingPolicyForm {
    primaryColor?: string;
    backgroundColor?: string;
    warnColor?: string;
    fontColor?: string;
    hideLoginNameSuffix?: boolean;
    disableWatermark?: boolean;
}

const props = defineProps<{
    branding: BrandingPolicyForm | null;
    busy: boolean;
    dirty: boolean;
    canActivate: boolean;
    draftState: string;
    feedback?: Feedback;
}>();

const emit = defineEmits<{
    save: [];
    activate: [];
    reset: [];
}>();

const hideLoginNameSuffixModel = computed({
    get: () => props.branding?.hideLoginNameSuffix ?? false,
    set: (v: boolean) => {
        if (props.branding) props.branding.hideLoginNameSuffix = v;
    }
});

const disableWatermarkModel = computed({
    get: () => props.branding?.disableWatermark ?? false,
    set: (v: boolean) => {
        if (props.branding) props.branding.disableWatermark = v;
    }
});

void emit;
</script>
