<template>
    <PageTemplate title="ZITADEL sign-in branding" :tabs="tabs" fill>
        <div class="zitadel-branding flex flex-col">
            <h2 class="sr-only">ZITADEL sign-in branding</h2>
            <BrandingOrganizationSection v-model:org-id="orgId" :busy="busy" :feedback="feedback.organization" @load="loadAll" />
            <SettingsPanel title="Sign-in appearance" :open="true">
                <BrandingPolicySection
                    :feedback="feedback.appearance"
                    :branding="branding"
                    :dirty="brandingDirty"
                    :can-activate="canActivate"
                    :draft-state="draftState"
                    :busy="busy || !organizationReady"
                    @save="saveBranding"
                    @activate="activateBranding"
                    @reset="resetBranding"
                />
                <BrandingAssetsSection
                    :feedback="feedback.assets"
                    v-model:raw="previewRaw"
                    v-model:theme="previewTheme"
                    v-model:logo-broken="logoBroken"
                    v-model:icon-broken="iconBroken"
                    :org-id="orgId"
                    :busy="busy || !organizationReady"
                    :preview="preview"
                    :assets="preview ?? activePolicy"
                    :preview-json="previewJson"
                    :preview-style="previewStyle"
                    :preview-logo-url="previewLogoUrl"
                    :preview-icon-url="previewIconUrl"
                    :login-name-sample="previewLoginNameSample"
                    :watermark-hidden="previewWatermarkHidden"
                    :live-login-url="liveLoginUrl"
                    @upload-asset="onAssetUpload"
                    @delete-asset="onAssetDelete"
                    @upload-font="uploadFont"
                    @delete-font="deleteFont"
                    @load-preview="loadPreview"
                />
            </SettingsPanel>
            <SettingsPanel title="Login text">
                <BrandingLoginTextSection
                    v-if="rpc.canCall('login_text.GetText')"
                    :feedback="feedback.login"
                    v-model:language="loginTextLanguage"
                    v-model:raw="loginTextRaw"
                    :loaded="loginText !== null"
                    :busy="busy || !organizationReady"
                    @load="loadLoginText"
                    @save="saveLoginText"
                    @reset="resetLoginText"
                />
            </SettingsPanel>
            <SettingsPanel title="Emails & messages">
                <BrandingMessageTextSection
                    :feedback="feedback.message"
                    v-model:type="messageTextType"
                    v-model:language="messageTextLanguage"
                    v-model:draft="messageTextDraft"
                    :fields="messageTextFields"
                    :loaded="messageText !== null"
                    :busy="busy || !organizationReady"
                    @load="loadMessageText"
                    @save="saveMessageText"
                    @reset="resetMessageText"
                />
                <BrandingNotificationSection
                    :feedback="feedback.notification"
                    :policy="notificationPolicy"
                    :busy="busy || !organizationReady"
                    @save="saveNotificationPolicy"
                    @reset="resetNotificationPolicy"
                />
                <BrandingMailTemplateSection
                    :feedback="feedback.mail"
                    v-model:template="mailTemplate"
                    :is-default="mailTemplateIsDefault"
                    :empty="mailTemplateEmpty"
                    :busy="busy || !organizationReady"
                    @load="loadMailTemplate"
                    @save="saveMailTemplate"
                    @reset="resetMailTemplate"
                />
            </SettingsPanel>
            <SettingsPanel title="Legal & support">
                <BrandingPrivacySection
                    :feedback="feedback.privacy"
                    :privacy="privacy"
                    :busy="busy || !organizationReady"
                    @save="savePrivacy"
                    @reset="resetPrivacy"
                />
                <details class="br-options">
                    <summary>Domain and registration options</summary>
                <BrandingDomainSection
                    v-if="rpc.canCall('domain_policy.SetPolicy')"
                    :feedback="feedback.domain"
                    :policy="domainPolicy"
                    :busy="busy || !organizationReady"
                    @save="saveDomainPolicy"
                    @reset="resetDomainPolicy"
                />
                <BrandingRestrictionsSection
                    :feedback="feedback.restrictions"
                    v-if="canAccessPlatformAdmin"
                    v-model:languages="restrictionsLanguages"
                    :restrictions="restrictions"
                    :busy="busy"
                    @save="saveRestrictions"
                />
                </details>
            </SettingsPanel>
        </div>
    </PageTemplate>
</template>

<script setup lang="ts">
import {storeToRefs} from 'pinia';
import {
    type ComputedRef,
    computed,
    inject,
    onMounted,
    reactive,
    ref,
    watch
} from 'vue';

import SettingsPanel from '@/components/core/SettingsPanel.vue';
import {parseLoginText} from '@/helpers/zitadelLoginText';

import type {Feedback} from '@/components/core/FormFeedback.vue';
import '@/styles/branding.css';

import PageTemplate from '@/components/core/PageTemplate.vue';
import {relativeLuminance} from '@/helpers/colorContrast';
import {rpcErrorMessage} from '@/helpers/rpcError';
import {useRpcPermissions} from '@/helpers/rpcPermissions';
import {
    brandingSetPayload as buildBrandingSetPayload,
    isMailTemplateEmpty,
    messageTextFieldsFor
} from '@/helpers/zitadelMessageText';
import {useAuthStore} from '@/stores/auth';
import {sendRPC} from '@/tools/websocket';

import BrandingAssetsSection from './BrandingAssetsSection.vue';
import BrandingDomainSection from './BrandingDomainSection.vue';
import BrandingLoginTextSection from './BrandingLoginTextSection.vue';
import BrandingMailTemplateSection from './BrandingMailTemplateSection.vue';
import BrandingMessageTextSection from './BrandingMessageTextSection.vue';
import BrandingNotificationSection from './BrandingNotificationSection.vue';
import BrandingOrganizationSection from './BrandingOrganizationSection.vue';
import BrandingPolicySection from './BrandingPolicySection.vue';
import BrandingPrivacySection from './BrandingPrivacySection.vue';
import BrandingRestrictionsSection from './BrandingRestrictionsSection.vue';

import type {RouteTab} from '@/types/page-template';

interface BrandingPolicy {
    primaryColor?: string;
    warnColor?: string;
    backgroundColor?: string;
    fontColor?: string;
    hideLoginNameSuffix?: boolean;
    disableWatermark?: boolean;
}

interface PrivacyPolicy {
    tosLink?: string;
    privacyLink?: string;
    helpLink?: string;
    supportEmail?: string;
}

interface RestrictionsPolicy {
    disallowPublicOrgRegistration?: boolean;
    allowedLanguages?: string[];
}

interface DomainPolicy {
    userLoginMustBeDomain?: boolean;
    validateOrgDomains?: boolean;
    smtpSenderAddressMatchesInstanceDomain?: boolean;
}

interface NotificationPolicy {
    passwordChange?: boolean;
}

const tabs = inject<ComputedRef<RouteTab[]>>(
    'settingsTabs',
    computed(() => [])
);

const orgId = ref('');
const branding = ref<BrandingPolicy | null>(null);
const privacy = ref<PrivacyPolicy | null>(null);
const restrictions = ref<RestrictionsPolicy | null>(null);
const restrictionsLanguages = ref('');
const domainPolicy = ref<DomainPolicy | null>(null);
const notificationPolicy = ref<NotificationPolicy | null>(null);

const loginTextLanguage = ref('en');
const loginText = ref<Record<string, unknown> | null>(null);
const loginTextRaw = ref('');

const messageTextType = ref('password_reset');
const messageTextLanguage = ref('en');
const messageText = ref<Record<string, unknown> | null>(null);
const messageTextDraft = ref<Record<string, string>>({});

watch([orgId, messageTextType, messageTextLanguage], () => {
    messageText.value = null;
    messageTextDraft.value = {};
    delete feedback.message;
});
watch([orgId, loginTextLanguage], () => {
    loginText.value = null;
    loginTextRaw.value = '';
    delete feedback.login;
});

// Zitadel message_text fields per type. Source of truth in helper.
const messageTextFields = computed(() =>
    messageTextFieldsFor(messageTextType.value)
);

// Custom HTML email template — wholesale Zitadel scaffold override.
const mailTemplate = ref<string | null>(null);
const mailTemplateIsDefault = ref(true);

const mailTemplateEmpty = computed(() =>
    isMailTemplateEmpty(mailTemplate.value)
);

const busy = ref(false);
type FeedbackSection =
    | 'organization'
    | 'appearance'
    | 'assets'
    | 'login'
    | 'message'
    | 'notification'
    | 'mail'
    | 'privacy'
    | 'domain'
    | 'restrictions';
const feedback = reactive<Partial<Record<FeedbackSection, Feedback>>>({});
const loadedOrgId = ref('');
let orgRevision = 0;
const organizationReady = computed(
    () => !!loadedOrgId.value && loadedOrgId.value === orgId.value
);
const savedBranding = ref<BrandingPolicy | null>(null);
const activePolicy = ref<Record<string, string | boolean | undefined> | null>(
    null
);
const draftVerified = ref(false);
const brandingDirty = computed(
    () =>
        JSON.stringify(buildBrandingSetPayload({...branding.value}, '')) !==
        JSON.stringify(buildBrandingSetPayload({...savedBranding.value}, ''))
);
const canActivate = computed(
    () =>
        organizationReady.value &&
        draftVerified.value &&
        !brandingDirty.value &&
        policySignature(preview.value) !== policySignature(activePolicy.value)
);
const draftState = computed(() =>
    brandingDirty.value
        ? 'Unsaved changes'
        : !draftVerified.value
          ? 'Draft unavailable'
          : canActivate.value
            ? 'Saved draft'
            : 'Active'
);

function policySignature(policy: Record<string, unknown> | null): string {
    if (!policy) return '';
    const value = buildBrandingSetPayload(policy, '');
    for (const key of [
        'logoUrl',
        'logoUrlDark',
        'iconUrl',
        'iconUrlDark',
        'fontUrl'
    ])
        value[key] = policy[key] ?? '';
    return JSON.stringify(value);
}

function flash(message: string, section: FeedbackSection): void {
    feedback[section] = {message};
}
function fail(error: unknown, section: FeedbackSection = 'organization'): void {
    feedback[section] = {message: rpcErrorMessage(error), error: true};
}

watch(
    orgId,
    () => {
        orgRevision++;
        loadedOrgId.value = '';
        branding.value = null;
        savedBranding.value = null;
        activePolicy.value = null;
        preview.value = null;
        previewJson.value = '';
        draftVerified.value = false;
        privacy.value = null;
        domainPolicy.value = null;
        notificationPolicy.value = null;
        mailTemplate.value = null;
        mailTemplateIsDefault.value = true;
        for (const key of Object.keys(feedback) as FeedbackSection[])
            delete feedback[key];
    },
    {flush: 'sync'}
);

const authStore = useAuthStore();
const {canAccessPlatformAdmin} = storeToRefs(authStore);
const rpc = useRpcPermissions();
const canManageBranding = computed(() => rpc.canCall('Branding.SetPolicy'));

async function loadAll(): Promise<void> {
    if (busy.value) return;
    if (!canManageBranding.value) {
        fail('Admin role required.');
        return;
    }
    if (!orgId.value.trim()) {
        fail('Enter a ZITADEL organization ID.');
        return;
    }
    const scope = orgId.value;
    const revision = orgRevision;
    busy.value = true;
    delete feedback.organization;
    draftVerified.value = false;
    try {
        const [active, draft, p, dp, np] = await Promise.all([
            sendRPC<Record<string, string | boolean>>(
                'FLEET_MANAGER',
                'Branding.GetPolicy',
                {orgId: scope}
            ),
            sendRPC<Record<string, string | boolean>>(
                'FLEET_MANAGER',
                'Branding.GetPreview',
                {orgId: scope}
            ),
            sendRPC<PrivacyPolicy>('FLEET_MANAGER', 'Privacy.GetPolicy', {
                orgId: scope
            }),
            sendRPC<DomainPolicy>('FLEET_MANAGER', 'domain_policy.GetPolicy', {
                orgId: scope
            }),
            sendRPC<NotificationPolicy>(
                'FLEET_MANAGER',
                'notification_policy.GetPolicy',
                {orgId: scope}
            )
        ]);
        if (revision !== orgRevision) return;
        if (!active) throw new Error('Branding unavailable. Try Load again.');
        activePolicy.value = active;
        branding.value = {...(draft ?? active)};
        savedBranding.value = {...branding.value};
        applyPreview(draft);
        const theme = (draft ?? active).themeMode;
        previewTheme.value =
            theme === 'THEME_MODE_DARK' ||
            (theme === 'THEME_MODE_AUTO' &&
                window.matchMedia?.('(prefers-color-scheme: dark)').matches)
                ? 'dark'
                : 'light';
        privacy.value = p;
        domainPolicy.value = dp;
        notificationPolicy.value = np;
        loadedOrgId.value = scope;
        flash('Organization loaded.', 'organization');
    } catch (err) {
        if (revision === orgRevision) fail(err);
    } finally {
        busy.value = false;
    }
}

function feedbackScope(section: FeedbackSection): string {
    if (section === 'login') return loginTextLanguage.value;
    if (section === 'message') return `${messageTextType.value}:${messageTextLanguage.value}`;
    return '';
}

async function withBusy(
    section: FeedbackSection,
    action: () => Promise<unknown>,
    ok: string
): Promise<boolean> {
    if (busy.value) return false;
    if (!canManageBranding.value) {
        fail('Admin role required.', section);
        return false;
    }
    if (!organizationReady.value && section !== 'restrictions') {
        fail('Load an organization first.', section);
        return false;
    }
    const revision = orgRevision;
    const selection = feedbackScope(section);
    busy.value = true;
    delete feedback[section];
    try {
        await action();
        if (revision !== orgRevision || selection !== feedbackScope(section)) return false;
        flash(ok, section);
        return true;
    } catch (err) {
        if (revision === orgRevision && selection === feedbackScope(section)) fail(err, section);
        return false;
    } finally {
        busy.value = false;
    }
}

async function saveBranding(): Promise<void> {
    if (!brandingDirty.value) return;
    const scope = orgId.value;
    const revision = orgRevision;
    const snapshot = {...branding.value};
    await withBusy(
        'appearance',
        async () => {
            await sendRPC(
                'FLEET_MANAGER',
                'Branding.SetPolicy',
                buildBrandingSetPayload(snapshot, scope)
            );
            if (revision !== orgRevision) return;
            savedBranding.value = snapshot;
            draftVerified.value = false;
            await refreshPreview(scope, revision);
        },
        'Draft saved. Ready to activate.'
    );
}

// ── Asset uploads (logo / icon / font) ──
// Reads the picked file as base64 (strip the data: prefix Zitadel rejects),
// posts the matching SetLogo/SetIcon/SetFont RPC, clears the input.
const previewJson = ref('');
const preview = ref<Record<string, string | boolean | undefined> | null>(null);
const previewRaw = ref(false);
const previewTheme = ref<'light' | 'dark'>('light');
// Per-asset broken-image flags so a 404'd policy URL falls back to the
// placeholder instead of rendering the browser's broken-image glyph.
const logoBroken = ref(false);
const iconBroken = ref(false);

function pickStr(key: string): string {
    const v = preview.value?.[key];
    return typeof v === 'string' ? v : '';
}

function pickBool(key: string): boolean {
    return preview.value?.[key] === true;
}

// Light/dark variants — Zitadel returns parallel sets (primaryColor +
// primaryColorDark, logoUrl + logoUrlDark, etc.). Variant fields fall
// back to the non-suffixed version when the dark theme leaves them unset.
function variant(base: string): string {
    if (previewTheme.value === 'dark') {
        return pickStr(`${base}Dark`) || pickStr(base);
    }
    return pickStr(base);
}

const previewLogoUrl = computed(() => variant('logoUrl'));
const previewIconUrl = computed(() => variant('iconUrl'));

// When the policy reloads or theme flips, clear any prior 404 flag so
// the new asset gets a fresh chance to render.
watch([previewTheme, previewLogoUrl], () => {
    logoBroken.value = false;
});
watch([previewTheme, previewIconUrl], () => {
    iconBroken.value = false;
});

// Derive a CSS font-family name from the fontUrl. The named font won't
// load without @font-face anyway, so the value is mostly cosmetic — but
// we still must reject anything that could escape the quoted string and
// break the surrounding CSS (data: URIs, paths with `;` / `,` / `"`).
const FONT_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
function fontFamilyFromUrl(url: string): string {
    if (!url) return 'system-ui, sans-serif';
    const path = url.split(/[?#]/)[0];
    const file = path.split('/').pop() ?? '';
    const raw = file.split('.')[0] ?? '';
    return FONT_NAME_RE.test(raw)
        ? `"${raw}", system-ui, sans-serif`
        : 'system-ui, sans-serif';
}

// Zitadel-branding preview fallbacks. Hex literals are JS defaults that
// drive runtime --brand-* CSS vars; not chrome subject to token discipline.
const previewStyle = computed(() => {
    if (!preview.value) return {};
    const isDark = previewTheme.value === 'dark';
    const primary = variant('primaryColor') || '#5b8def';
    return {
        '--brand-primary': primary,
        '--brand-on-primary':
            relativeLuminance(primary) > 0.5 ? '#0f172a' : '#ffffff',
        '--brand-background':
            variant('backgroundColor') || (isDark ? '#0f172a' : '#ffffff'),
        '--brand-warn': variant('warnColor') || '#ef4444',
        '--brand-font':
            variant('fontColor') || (isDark ? '#eaf4ff' : '#0f172a'),
        '--brand-font-family': fontFamilyFromUrl(pickStr('fontUrl'))
    } as Record<string, string>;
});

// hideLoginNameSuffix true → no @org-domain shown after the username.
// Mock the username with or without the suffix so admins see the result.
const previewLoginNameSample = computed(() =>
    pickBool('hideLoginNameSuffix')
        ? 'alice'
        : `alice@${orgId.value || 'example'}.shelly`
);

// disableWatermark true → suppress the "Powered by Zitadel" footer.
const previewWatermarkHidden = computed(() => pickBool('disableWatermark'));

// Out-of-band live verification: open Zitadel's actual login URL so
// admin can confirm the policy after they hit Activate. Path is the
// Login V2 entry (the default for Zitadel v4+); pre-v4 instances would
// need /ui/login/loginname instead — flag if the deploy line ever
// drifts back. The org param scopes to the previewed tenant.
const liveLoginUrl = computed(() => {
    const issuer = window.__FM_RUNTIME_CONFIG__?.oidc?.authority;
    if (!issuer || !orgId.value) return '';
    const base = issuer.replace(/\/$/, '');
    return `${base}/ui/v2/login/loginname?organization=${encodeURIComponent(orgId.value)}`;
});

function fileToBase64(file: File): Promise<{base64: string; type: string}> {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
            const out = String(r.result ?? '');
            const idx = out.indexOf(',');
            resolve({
                base64: idx >= 0 ? out.slice(idx + 1) : out,
                type: file.type
            });
        };
        r.onerror = () => reject(r.error ?? new Error('read failed'));
        r.readAsDataURL(file);
    });
}

// BrandingAssetsSection emits {kind, theme, event} bundles — keep the
// positional uploadAsset/deleteAsset signatures and add thin adapters
// the template binds.
function onAssetUpload(args: {
    kind: 'logo' | 'icon';
    theme: 'light' | 'dark';
    event: Event;
}): Promise<void> {
    return uploadAsset(args.kind, args.theme, args.event);
}

function onAssetDelete(args: {
    kind: 'logo' | 'icon';
    theme: 'light' | 'dark';
}): Promise<boolean> {
    return deleteAsset(args.kind, args.theme);
}

async function uploadAsset(
    kind: 'logo' | 'icon',
    theme: 'light' | 'dark',
    e: Event
): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const uploadOrgId = orgId.value;
    const revision = orgRevision;
    const method = kind === 'logo' ? 'Branding.SetLogo' : 'Branding.SetIcon';
    await withBusy(
        'assets',
        async () => {
            const {base64, type} = await fileToBase64(file);
            await sendRPC('FLEET_MANAGER', method, {
                orgId: uploadOrgId,
                fileBase64: base64,
                contentType: type,
                theme
            });
            if (revision === orgRevision) {
                draftVerified.value = false;
                await refreshPreview(uploadOrgId, revision);
            }
        },
        `${kind} (${theme}) uploaded.`
    );
}

function deleteAsset(
    kind: 'logo' | 'icon',
    theme: 'light' | 'dark'
): Promise<boolean> {
    const method =
        kind === 'logo' ? 'Branding.DeleteLogo' : 'Branding.DeleteIcon';
    const scope = orgId.value;
    const revision = orgRevision;
    return withBusy(
        'assets',
        async () => {
            await sendRPC('FLEET_MANAGER', method, {orgId: scope, theme});
            if (revision === orgRevision) {
                draftVerified.value = false;
                await refreshPreview(scope, revision);
            }
        },
        `${kind} removed from draft.`
    );
}

async function uploadFont(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const uploadOrgId = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'assets',
        async () => {
            const {base64, type} = await fileToBase64(file);
            await sendRPC('FLEET_MANAGER', 'Branding.SetFont', {
                orgId: uploadOrgId,
                fileBase64: base64,
                contentType: type
            });
            if (revision === orgRevision) {
                draftVerified.value = false;
                await refreshPreview(uploadOrgId, revision);
            }
        },
        'Font uploaded.'
    );
}

function deleteFont(): Promise<boolean> {
    const scope = orgId.value;
    const revision = orgRevision;
    return withBusy(
        'assets',
        async () => {
            await sendRPC('FLEET_MANAGER', 'Branding.DeleteFont', {
                orgId: scope
            });
            if (revision === orgRevision) {
                draftVerified.value = false;
                await refreshPreview(scope, revision);
            }
        },
        'Font removed from draft.'
    );
}

function applyPreview(value: Record<string, string | boolean> | null): void {
    preview.value = value;
    draftVerified.value = value !== null;
    previewJson.value = JSON.stringify(value, null, 2);
    logoBroken.value = false;
    iconBroken.value = false;
}

async function refreshPreview(scope: string, revision: number): Promise<void> {
    const value = await sendRPC<Record<string, string | boolean> | null>(
        'FLEET_MANAGER',
        'Branding.GetPreview',
        {orgId: scope}
    );
    if (revision !== orgRevision) return;
    const keepEdits = brandingDirty.value;
    applyPreview(value);
    if (value) {
        savedBranding.value = {...value};
        if (!keepEdits) branding.value = {...value};
    }
    if (!value)
        throw new Error(
            'Draft unavailable. Refresh the preview before activating.'
        );
}

async function loadPreview(): Promise<void> {
    const scope = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'assets',
        () => refreshPreview(scope, revision),
        'Preview refreshed.'
    );
}

async function activateBranding(): Promise<void> {
    if (!canActivate.value || brandingDirty.value) return;
    const scope = orgId.value;
    const revision = orgRevision;
    const snapshot = {...preview.value};
    await withBusy(
        'appearance',
        async () => {
            await sendRPC('FLEET_MANAGER', 'Branding.Activate', {orgId: scope});
            if (revision === orgRevision) activePolicy.value = snapshot;
        },
        'Branding is active.'
    );
}

async function resetBranding(): Promise<void> {
    const scope = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'appearance',
        async () => {
            await sendRPC('FLEET_MANAGER', 'Branding.Reset', {orgId: scope});
            if (revision !== orgRevision) return;
            branding.value = null;
            savedBranding.value = null;
            preview.value = null;
            draftVerified.value = false;
            const active = await sendRPC<Record<string, string | boolean>>(
                'FLEET_MANAGER',
                'Branding.GetPolicy',
                {orgId: scope}
            );
            if (revision !== orgRevision) return;
            if (!active)
                throw new Error(
                    'Defaults restored. Load the organization to refresh.'
                );
            activePolicy.value = active;
            branding.value = {...active};
            savedBranding.value = {...active};
            applyPreview(active);
        },
        'Organization branding removed. Instance defaults are active.'
    );
}

function privacySetPayload(): Record<string, unknown> {
    const p = (privacy.value ?? {}) as Record<string, unknown>;
    const allowed = [
        'tosLink',
        'privacyLink',
        'helpLink',
        'supportEmail',
        'docsLink',
        'customLink',
        'customLinkText'
    ] as const;
    const out: Record<string, unknown> = {orgId: orgId.value};
    for (const k of allowed) {
        if (p[k] !== undefined) out[k] = p[k];
    }
    return out;
}

const savePrivacy = (): Promise<boolean> =>
    withBusy(
        'privacy',
        () =>
            sendRPC('FLEET_MANAGER', 'Privacy.SetPolicy', privacySetPayload()),
        'Privacy policy saved.'
    );

async function resetPrivacy(): Promise<void> {
    const scope = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'privacy',
        async () => {
            await sendRPC('FLEET_MANAGER', 'Privacy.Reset', {orgId: scope});
            if (revision !== orgRevision) return;
            privacy.value = null;
            const value = await sendRPC<PrivacyPolicy>(
                'FLEET_MANAGER',
                'Privacy.GetPolicy',
                {orgId: scope}
            );
            if (revision === orgRevision) privacy.value = value;
        },
        'Defaults restored.'
    );
}

async function saveRestrictions(): Promise<void> {
    if (!canAccessPlatformAdmin.value) return;
    if (!restrictions.value) return;
    const langs = restrictionsLanguages.value
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean);
    await withBusy(
        'restrictions',
        () =>
            sendRPC('FLEET_MANAGER', 'Restrictions.Set', {
                disallowPublicOrgRegistration:
                    restrictions.value?.disallowPublicOrgRegistration,
                allowedLanguages: langs.length ? langs : undefined
            }),
        'Restrictions saved.'
    );
}

function domainPolicySetPayload(): Record<string, unknown> {
    const d = (domainPolicy.value ?? {}) as Record<string, unknown>;
    const allowed = [
        'userLoginMustBeDomain',
        'validateOrgDomains',
        'smtpSenderAddressMatchesInstanceDomain'
    ] as const;
    const out: Record<string, unknown> = {orgId: orgId.value};
    for (const k of allowed) {
        if (d[k] !== undefined) out[k] = d[k];
    }
    return out;
}

const saveDomainPolicy = (): Promise<boolean> =>
    withBusy(
        'domain',
        () =>
            sendRPC(
                'FLEET_MANAGER',
                'domain_policy.SetPolicy',
                domainPolicySetPayload()
            ),
        'Domain policy saved.'
    );

async function resetDomainPolicy(): Promise<void> {
    const scope = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'domain',
        async () => {
            await sendRPC('FLEET_MANAGER', 'domain_policy.Reset', {
                orgId: scope
            });
            if (revision !== orgRevision) return;
            domainPolicy.value = null;
            const value = await sendRPC<DomainPolicy>(
                'FLEET_MANAGER',
                'domain_policy.GetPolicy',
                {orgId: scope}
            );
            if (revision === orgRevision) domainPolicy.value = value;
        },
        'Defaults restored.'
    );
}

function notificationPolicySetPayload(): Record<string, unknown> {
    const n = (notificationPolicy.value ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {orgId: orgId.value};
    if (n.passwordChange !== undefined) out.passwordChange = n.passwordChange;
    return out;
}

const saveNotificationPolicy = (): Promise<boolean> =>
    withBusy(
        'notification',
        () =>
            sendRPC(
                'FLEET_MANAGER',
                'notification_policy.SetPolicy',
                notificationPolicySetPayload()
            ),
        'Notification policy saved.'
    );

async function resetNotificationPolicy(): Promise<void> {
    const scope = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'notification',
        async () => {
            await sendRPC('FLEET_MANAGER', 'notification_policy.Reset', {
                orgId: scope
            });
            if (revision !== orgRevision) return;
            notificationPolicy.value = null;
            const value = await sendRPC<NotificationPolicy>(
                'FLEET_MANAGER',
                'notification_policy.GetPolicy',
                {orgId: scope}
            );
            if (revision === orgRevision) notificationPolicy.value = value;
        },
        'Defaults restored.'
    );
}

async function loadLoginText(): Promise<void> {
    const scope = {orgId: orgId.value, language: loginTextLanguage.value};
    const revision = orgRevision;
    await withBusy(
        'login',
        async () => {
            const text = await sendRPC<Record<string, unknown>>(
                'FLEET_MANAGER',
                'login_text.GetText',
                scope
            );
            if (
                revision !== orgRevision ||
                loginTextLanguage.value !== scope.language
            )
                return;
            loginText.value = text ?? {};
            loginTextRaw.value = JSON.stringify(text ?? {}, null, 2);
        },
        'Login text loaded.'
    );
}

async function saveLoginText(): Promise<void> {
    const parsed = parseLoginText(loginTextRaw.value);
    if (!parsed) {
        fail('Enter a JSON object in Advanced to continue.', 'login');
        return;
    }
    await withBusy(
        'login',
        () =>
            sendRPC('FLEET_MANAGER', 'login_text.SetText', {
                orgId: orgId.value,
                language: loginTextLanguage.value,
                text: parsed
            }),
        'Login text saved.'
    );
}

async function resetLoginText(): Promise<void> {
    const scope = {orgId: orgId.value, language: loginTextLanguage.value};
    const revision = orgRevision;
    await withBusy(
        'login',
        async () => {
            await sendRPC('FLEET_MANAGER', 'login_text.Reset', scope);
            if (
                revision !== orgRevision ||
                loginTextLanguage.value !== scope.language
            )
                return;
            loginText.value = null;
            loginTextRaw.value = '';
            const text = await sendRPC<Record<string, unknown>>(
                'FLEET_MANAGER',
                'login_text.GetText',
                scope
            );
            if (
                revision !== orgRevision ||
                orgId.value !== scope.orgId ||
                loginTextLanguage.value !== scope.language
            )
                return;
            loginText.value = text ?? {};
            loginTextRaw.value = JSON.stringify(text ?? {}, null, 2);
        },
        'Login text reset.'
    );
}

function messageTextScope() {
    return {
        orgId: orgId.value,
        type: messageTextType.value,
        language: messageTextLanguage.value
    };
}

function matchesMessageTextScope(scope: ReturnType<typeof messageTextScope>) {
    return (
        orgId.value === scope.orgId &&
        messageTextType.value === scope.type &&
        messageTextLanguage.value === scope.language
    );
}

async function refreshMessageText(
    scope: ReturnType<typeof messageTextScope>
): Promise<void> {
    const revision = orgRevision;
    const text = await sendRPC<Record<string, unknown>>(
        'FLEET_MANAGER',
        'message_text.GetText',
        scope
    );
    if (revision !== orgRevision || !matchesMessageTextScope(scope)) return;
    messageText.value = text ?? {};
    const draft: Record<string, string> = {};
    for (const field of messageTextFields.value) {
        const value = text?.[field.key];
        draft[field.key] = typeof value === 'string' ? value : '';
    }
    messageTextDraft.value = draft;
}

async function loadMessageText(): Promise<void> {
    const scope = messageTextScope();
    await withBusy(
        'message',
        () => refreshMessageText(scope),
        'Message text loaded.'
    );
}

async function saveMessageText(): Promise<void> {
    // Build payload from the structured draft. Empty strings are
    // dropped so Zitadel falls back to its default for that field.
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(messageTextDraft.value)) {
        if (typeof v === 'string' && v.trim() !== '') payload[k] = v;
    }
    await withBusy(
        'message',
        () =>
            sendRPC('FLEET_MANAGER', 'message_text.SetText', {
                ...payload,
                orgId: orgId.value,
                type: messageTextType.value,
                language: messageTextLanguage.value
            }),
        'Message text saved.'
    );
}

async function resetMessageText(): Promise<void> {
    const scope = messageTextScope();
    await withBusy(
        'message',
        async () => {
            await sendRPC('FLEET_MANAGER', 'message_text.Reset', scope);
            if (!matchesMessageTextScope(scope)) return;
            messageText.value = null;
            messageTextDraft.value = {};
            await refreshMessageText(scope);
        },
        'Message text reset.'
    );
}

async function loadMailTemplate(): Promise<void> {
    const scope = orgId.value;
    const revision = orgRevision;
    await withBusy(
        'mail',
        async () => {
            const t = await sendRPC<{template: string; isDefault: boolean}>(
                'FLEET_MANAGER',
                'Branding.GetMailTemplate',
                {orgId: scope}
            );
            if (revision !== orgRevision) return;
            mailTemplate.value = t?.template ?? '';
            mailTemplateIsDefault.value = t?.isDefault ?? true;
        },
        'Email template loaded.'
    );
}

async function saveMailTemplate(): Promise<void> {
    if (mailTemplateEmpty.value) return;
    if (!canManageBranding.value) return;
    const success = await withBusy(
        'mail',
        () =>
            sendRPC('FLEET_MANAGER', 'Branding.SetMailTemplate', {
                orgId: orgId.value,
                html: mailTemplate.value
            }),
        'Email template saved.'
    );
    if (success) mailTemplateIsDefault.value = false;
}

async function resetMailTemplate(): Promise<void> {
    const success = await withBusy(
        'mail',
        () =>
            sendRPC('FLEET_MANAGER', 'Branding.ResetMailTemplate', {
                orgId: orgId.value
            }),
        'Email template reset to default.'
    );
    if (success) {
        mailTemplate.value = '';
        mailTemplateIsDefault.value = true;
    }
}

onMounted(() => {
    if (!canAccessPlatformAdmin.value) return;
    // Restrictions is instance-scoped; provider support only.
    void (async () => {
        try {
            const r = await sendRPC<RestrictionsPolicy>(
                'FLEET_MANAGER',
                'Restrictions.Get',
                {}
            );
            restrictions.value = r ?? {};
            restrictionsLanguages.value = (r?.allowedLanguages ?? []).join(
                ', '
            );
        } catch {
            // Restrictions optional; ignore.
        }
    })();
});
</script>
