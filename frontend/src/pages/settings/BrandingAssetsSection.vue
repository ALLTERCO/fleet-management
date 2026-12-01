<template>
    <section class="br-section flex flex-col">
        <div class="br-assets grid">
            <div class="br-asset-fields flex flex-col">
            <div
                v-for="kind in ASSET_KINDS"
                :key="kind"
                class="br-asset grid"
            >
                <h4 class="br-asset__title">
                    {{ kind === 'logo' ? 'Logo' : 'Icon' }}
                </h4>
                <div class="br-asset__themes grid">
                    <div
                        v-for="theme in ASSET_THEMES"
                        :key="theme"
                        class="br-asset__theme flex flex-col"
                    >
                        <span class="br-asset__label">{{ theme }}</span>
                        <div class="br-asset__preview flex items-center justify-center">
                            <img v-if="assetUrl(kind, theme) && !broken[assetUrl(kind, theme)]" :src="assetUrl(kind, theme)" :alt="`${theme} ${kind}`" @error="broken[assetUrl(kind, theme)] = true" />
                            <span v-else class="br-hint">{{ assetUrl(kind, theme) ? 'Preview unavailable' : `No ${kind}` }}</span>
                        </div>
                        <FileUploadField
                            :accept="kind === 'logo' ? 'image/png,image/svg+xml,image/jpeg,image/webp' : 'image/png,image/svg+xml,image/x-icon,image/webp'"
                            :disabled="busy"
                            :upload-label="assetUrl(kind, theme) ? `Replace ${theme} ${kind}` : `Upload ${theme} ${kind}`"
                            :show-delete="!!assetUrl(kind, theme) && assets?.isDefault !== true"
                            :delete-label="`Remove ${theme} ${kind}`"
                            @upload="(e) => $emit('upload-asset', {kind, theme, event: e})"
                            @delete="$emit('delete-asset', {kind, theme})"
                        />
                    </div>
                </div>
            </div>

            <div class="br-asset grid">
                <h4 class="br-asset__title">Font</h4>
                <div class="br-asset__theme flex flex-col">
                <span class="br-hint">{{ fontName }}</span>
                <FileUploadField
                    accept="font/ttf,application/font-ttf,application/x-font-ttf"
                    :disabled="busy"
                    :upload-label="fontUrl ? 'Replace font' : 'Upload TTF font'"
                    :show-delete="!!fontUrl && assets?.isDefault !== true"
                    delete-label="Remove font"
                    @upload="(e) => $emit('upload-font', e)"
                    @delete="$emit('delete-font')"
                />
                </div>
            </div>

            <FormFeedback :feedback="feedback" />
            </div>
            <details class="br-options br-login-preview" :open="widePreview">
                <summary>Preview saved draft</summary>
            <div class="br-actions flex flex-wrap">
                <Button
                    type="blue-hollow"

                    :disabled="busy"
                    @click="$emit('load-preview')"
                >
                    {{ preview ? 'Refresh preview' : 'Show preview' }}
                </Button>
                <Button
                    v-if="preview"
                    type="blue-hollow"

                    @click="rawModel = !rawModel"
                >
                    {{ rawModel ? 'Visual' : 'Raw JSON' }}
                </Button>

                <fieldset
                    v-if="preview && !rawModel"
                    class="br-preview-themes"
                    aria-label="Preview theme"
                >
                    <Button
                        v-for="theme in ASSET_THEMES"
                        :key="theme"
                        type="blue-hollow"
                        class="br-preview-themes__btn"
                        :class="{
                            'br-preview-themes__btn--active':
                                themeModel === theme
                        }"
                        :aria-pressed="themeModel === theme"
                        @click="themeModel = theme"
                    >
                        <i
                            class="fas"
                            :class="theme === 'light' ? 'fa-sun' : 'fa-moon'"
                        />
                        {{ theme === 'light' ? 'Light' : 'Dark' }}
                    </Button>
                </fieldset>

                <a
                    v-if="preview && liveLoginUrl"
                    class="br-policy-link"
                    :href="liveLoginUrl"
                    target="_blank"
                    rel="noopener"
                >
                    <i class="fas fa-arrow-up-right-from-square" />
                    Open live login
                </a>
            </div>


            <div
                v-if="preview && !rawModel"
                class="br-preview-stage"
                :style="previewStyle"
            >
                <div class="br-preview-chrome">
                    <div class="br-preview-chrome__url">
                        <i class="fas fa-lock" />
                        <img
                            v-if="previewIconUrl && !iconBrokenModel"
                            class="br-preview-chrome__favicon"
                            :src="previewIconUrl"
                            alt=""
                            aria-hidden="true"
                            @error="iconBrokenModel = true"
                        />
                        <span>
                            ZITADEL sign-in preview
                        </span>
                    </div>
                </div>

                <div class="br-preview-mock">
                    <header class="br-preview-mock__hero">
                        <img
                            v-if="previewLogoUrl && !logoBrokenModel"
                            class="br-preview-mock__logo"
                            :src="previewLogoUrl"
                            alt="Brand logo"
                            @error="logoBrokenModel = true"
                        />
                        <div
                            v-else
                            class="br-preview-mock__logo-placeholder"
                        >
                            LOGO
                        </div>
                        <h4 class="br-preview-mock__title">Welcome back</h4>
                        <p class="br-preview-mock__sub">
                            Sign in to continue to your account
                        </p>
                    </header>

                    <div class="br-preview-mock__form">

                        <div class="br-preview-mock__field">
                            <span class="br-preview-mock__field-label">
                                Email
                            </span>
                            <span class="br-preview-mock__field-value">
                                {{ loginNameSample }}
                            </span>
                        </div>
                        <div class="br-preview-mock__field">
                            <span class="br-preview-mock__field-label">
                                Password
                            </span>
                            <span
                                class="br-preview-mock__field-value br-preview-mock__field-value--dots"
                            >
                                ••••••••••
                            </span>
                        </div>
                        <div class="br-preview-mock__cta">Continue</div>
                    </div>

                    <p
                        v-if="preview?.warnColor"
                        class="br-preview-mock__warn"
                    >
                        <i class="fas fa-circle-info" />
                        Example warning
                    </p>
                    <p
                        v-if="!watermarkHidden"
                        class="br-preview-mock__watermark"
                    >
                        Powered by ZITADEL
                    </p>
                </div>
            </div>

            <pre v-if="preview && rawModel" class="br-preview">{{
                previewJson
            }}</pre>
            </details>
        </div>
    </section>
</template>

<script setup lang="ts">
import {useMediaQuery} from '@vueuse/core';
import {computed, reactive, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import FileUploadField from '@/components/core/FileUploadField.vue';
import FormFeedback, {type Feedback} from '@/components/core/FormFeedback.vue';

const widePreview = useMediaQuery('(min-width: 1200px)');
const ASSET_KINDS = ['logo', 'icon'] as const;
const ASSET_THEMES = ['light', 'dark'] as const;

export type AssetKind = (typeof ASSET_KINDS)[number];
export type AssetTheme = (typeof ASSET_THEMES)[number];

const props = defineProps<{
    orgId: string;
    feedback?: Feedback;
    assets?: Record<string, string | boolean | undefined> | null;
    busy: boolean;
    preview: Record<string, string | boolean | undefined> | null;
    previewJson: string;
    previewStyle: Record<string, string>;
    previewLogoUrl: string;
    previewIconUrl: string;
    loginNameSample: string;
    watermarkHidden: boolean;
    liveLoginUrl: string;
}>();

const broken = reactive<Record<string, boolean>>({});
watch(
    () => props.assets,
    () => {
        for (const key of Object.keys(broken)) delete broken[key];
    }
);
function assetUrl(kind: AssetKind, theme: AssetTheme): string {
    const value = props.assets?.[`${kind}Url${theme === 'dark' ? 'Dark' : ''}`];
    return typeof value === 'string' ? value : '';
}
const fontUrl = computed(() =>
    typeof props.assets?.fontUrl === 'string' ? props.assets.fontUrl : ''
);
const fontName = computed(() => {
    if (!fontUrl.value) return 'Default font';
    const file = fontUrl.value.split(/[?#]/)[0].split('/').pop() ?? '';
    try {
        const name = decodeURIComponent(file);
        return /\.ttf$/i.test(name) ? name : 'Custom font';
    } catch {
        return 'Custom font';
    }
});

const rawModel = defineModel<boolean>('raw', {required: true});
const themeModel = defineModel<AssetTheme>('theme', {required: true});
const logoBrokenModel = defineModel<boolean>('logoBroken', {required: true});
const iconBrokenModel = defineModel<boolean>('iconBroken', {required: true});

defineEmits<{
    'upload-asset': [args: {kind: AssetKind; theme: AssetTheme; event: Event}];
    'delete-asset': [args: {kind: AssetKind; theme: AssetTheme}];
    'upload-font': [event: Event];
    'delete-font': [];
    'load-preview': [];
}>();
</script>
