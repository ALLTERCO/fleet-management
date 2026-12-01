<template>
    <div class="org-panel">
        <div class="org-panel__head flex items-center">
            <span class="org-panel__title">Organization defaults</span>
        </div>
        <div class="org-panel__body">
            <p v-if="loadFailed" role="alert" class="org-panel__error">
                Could not load organization settings.
                <Button type="blue-hollow" size="sm" @click="load">Try again</Button>
            </p>
            <div class="org-panel__field">
                <div class="org-panel__row flex items-center justify-between">
                    <div class="org-panel__row-label flex items-center">
                        <i class="fas fa-flag" aria-hidden="true" />
                        <span>Country</span>
                    </div>
                    <div ref="countryControl" class="org-panel__control">
                        <Dropdown
                            :groups="countryGroups"
                            :default="pickedCountry ?? undefined"
                            :to-default="!countryDialogOpen"
                            placeholder="Choose country"
                            aria-label="Country"
                            aria-describedby="country-review-hint"
                            searchable
                            :disabled="!canEdit || saving || !loaded"
                            @selected="pickCountry"
                        />
                        <p id="country-review-hint" class="org-panel__hint">Review changes before saving.</p>
                    </div>
                </div>
            </div>
            <div v-for="field in fields" :key="field.key" class="org-panel__field">
                <div class="org-panel__row flex items-start justify-between">
                    <div class="org-panel__row-label flex items-center">
                        <i :class="field.icon" aria-hidden="true" />
                        <span>{{ field.label }}</span>
                    </div>
                    <div class="org-panel__control">
                        <Dropdown
                            :groups="field.groups"
                            :default="selected[field.key] ?? UNSET"
                            :aria-label="field.label"
                            :searchable="field.searchable"
                            :disabled="!canEdit || saving || !loaded"
                            @selected="(value: string) => commit(field, value)"
                        />
                        <p v-if="resolvedHint(field)" class="org-panel__hint">{{ resolvedHint(field) }}</p>
                    </div>
                </div>
            </div>
            <div class="org-panel__field">
                <div class="org-panel__row flex items-center justify-between">
                    <div class="org-panel__row-label flex items-center">
                        <i class="fas fa-language" aria-hidden="true" />
                        <span>Language</span>
                    </div>
                    <div class="org-panel__control">
                        <Dropdown :groups="languageGroups" :default="'en'" aria-label="Language" disabled />
                    </div>
                </div>
            </div>
        </div>
    </div>
    <CountryChangeDialog
        v-model:include-regional-settings="includeRegionalSettings"
        :visible="countryDialogOpen"
        :saving="saving"
        :can-edit="canEdit"
        :current-country="countryName(savedCountry)"
        :next-country="countryName(pickedCountry)"
        :rows="countryReviewRows"
        :error="countrySaveError"
        @cancel="cancelCountry"
        @save="saveCountry"
    />
</template>

<script setup lang="ts">
import {computed, onMounted, reactive, ref, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import Dropdown from '@/components/core/Dropdown.vue';
import CountryChangeDialog from '@/components/pages/settings/CountryChangeDialog.vue';
import {
    listKnownCountries,
    localeForRegion,
    resolveCountryDefaults
} from '@/helpers/countryDefaults';
import {useAuthStore} from '@/stores/auth';
import {useOrganizationStore} from '@/stores/organization';
import {useToastStore} from '@/stores/toast';

import type {OrganizationProfile, OrganizationProfilePatch} from '@api/organization';

/** The four defaults an organization can set. Every one is nullable on the
 * wire, and null means "no organization default" — never a substituted value,
 * because a wrong currency is worse than an absent one.
 *
 * There is a fifth row on this screen, Language, that is not here: this
 * product ships English only, so there is nothing yet to store per
 * organization. It is a fixed, non-wire display below. */
type DefaultKey =
    | 'timezoneDefault'
    | 'localeDefault'
    | 'currencyDefault'
    | 'unitSystemDefault';

interface DropdownGroup {
    label: string;
    items: {value: string; label: string}[];
}

/** Every default here is picked from a list the runtime supplies, never
 *  typed, so there is no draft to validate and no free-text control. */
interface OrgDefaultField {
    key: DefaultKey;
    label: string;
    icon: string;
    hint: string;
    searchable: boolean;
    groups: DropdownGroup[];
    /** What the stored value means, shown under the control. */
    describe?: (value: string) => string | null;
}

// Sentinel for "no org default" — distinct from a real value so clearing maps
// to a null patch (the backend treats null as "clear").
const UNSET = '__unset__';

const toast = useToastStore();
const organization = useOrganizationStore();
const loaded = ref(false);
const loadFailed = ref(false);
// Organization.SetProfile is gated on organizations:update.
const auth = useAuthStore();
const canEdit = computed(() =>
    auth.canPerformComponent('organizations', 'update')
);

const selected = reactive<Record<DefaultKey, string | null>>({
    timezoneDefault: null,
    localeDefault: null,
    currencyDefault: null,
    unitSystemDefault: null
});
const drafts = reactive<Record<DefaultKey, string>>({
    timezoneDefault: '',
    localeDefault: '',
    currencyDefault: '',
    unitSystemDefault: ''
});
const extraZones = ref<string[]>([]);
const extraRegions = ref<string[]>([]);
const saving = ref(false);

// IANA / Olson tz database, read from the JS runtime — the standard zone list,
// no extra dependency. Older engines without supportedValuesOf get a small set
// that still covers the common cases; a saved zone is merged in on load.
function listTimezones(): string[] {
    try {
        return Intl.supportedValuesOf('timeZone');
    } catch {
        return ['UTC', 'Europe/London', 'Europe/Sofia', 'America/New_York'];
    }
}

// ISO 4217 codes from the same runtime table, for the same reason: a currency
// list that ships in code goes stale and always misses somebody's market.
function listCurrencies(): string[] {
    try {
        return Intl.supportedValuesOf('currency');
    } catch {
        return ['EUR', 'USD', 'GBP', 'BGN'];
    }
}

// Unlike 'currency' and 'timeZone', 'region' is not a supportedValuesOf key —
// ECMA-402 fixes that list to calendar/collation/currency/numberingSystem/
// timeZone/unit and does not cover regions. DisplayNames still IS the
// runtime's own region table, it is just not enumerable directly: it echoes
// an unrecognised code back unchanged, so trying every two-letter
// combination and keeping the ones whose resolved name differs from the
// code reads that table the only way it is exposed.
function listRegions(): string[] {
    try {
        const regionNames = new Intl.DisplayNames(['en'], {type: 'region'});
        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        const codes: string[] = [];
        for (const first of letters) {
            for (const second of letters) {
                const code = first + second;
                const name = regionNames.of(code);
                if (!name || name === code) continue;
                // A retired code (e.g. 'DD', the former East Germany) shares
                // its modern country's name — 'DE' does too, so keeping both
                // would list "Germany" twice. Locale canonicalisation is the
                // runtime's own map of retired subtags to their replacement;
                // a code the algorithm rewrites is the retired one, and its
                // replacement is already reached by this same scan.
                if (Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`) {
                    continue;
                }
                codes.push(code);
            }
        }
        return codes;
    } catch {
        return ['US', 'GB', 'DE', 'BG'];
    }
}

// A stored region a prior free-text locale carries that the scan above does
// not turn up must still be selectable — same reasoning as extraZones for
// timezone: never silently offer to clear a real saved value.
function regionCodeOf(tag: string): string | null {
    try {
        return new Intl.Locale(tag).region ?? null;
    } catch {
        return null;
    }
}

function displayName(
    value: string,
    type: 'currency' | 'language' | 'region'
): string | null {
    try {
        return new Intl.DisplayNames(['en'], {type}).of(value) ?? null;
    } catch {
        return null;
    }
}

function unsetGroup(label: string): DropdownGroup {
    return {label: 'Default', items: [{value: UNSET, label}]};
}

const timezoneGroups = computed<DropdownGroup[]>(() => {
    const byRegion = new Map<string, {value: string; label: string}[]>();
    for (const zone of [...extraZones.value, ...listTimezones()]) {
        const region = zone.includes('/') ? zone.split('/')[0] : 'Other';
        const items = byRegion.get(region) ?? [];
        if (!items.some((item) => item.value === zone)) {
            items.push({value: zone, label: zone});
        }
        byRegion.set(region, items);
    }
    return [
        unsetGroup('System default (UTC)'),
        ...[...byRegion.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([label, items]) => ({label, items}))
    ];
});

// Formatting locale and interface language are independent preferences.
const regionGroups = computed<DropdownGroup[]>(() => {
    const seen = new Set<string>();
    const items: {value: string; label: string}[] = [];
    for (const code of [...extraRegions.value, ...listRegions()]) {
        if (seen.has(code)) continue;
        seen.add(code);
        const locale = localeForRegion(code);
        if (!locale) continue;
        items.push({
            value: locale,
            label: displayName(code, 'region') ?? code
        });
    }
    items.sort((a, b) => a.label.localeCompare(b.label));
    const groups = [unsetGroup('Browser default'), {label: 'Regions', items}];
    const saved = selected.localeDefault;
    if (saved && !items.some((item) => item.value === saved)) {
        groups.splice(1, 0, {label: 'Current format', items: [{
            value: saved,
            label: displayName(saved, 'language') ?? saved
        }]});
    }
    return groups;
});

const currencyGroups = computed<DropdownGroup[]>(() => [
    unsetGroup('No default currency'),
    {
        label: 'Currencies',
        items: listCurrencies().map((code) => ({
            value: code,
            label: displayName(code, 'currency')
                ? `${code} — ${displayName(code, 'currency')}`
                : code
        }))
    }
]);

const unitSystemGroups: DropdownGroup[] = [
    unsetGroup('No default unit system'),
    {
        label: 'Unit system',
        items: [
            {value: 'metric', label: 'Metric (°C, kWh, m)'},
            {value: 'imperial', label: 'Imperial (°F, kWh, ft)'}
        ]
    }
];

// A fixed day above twelve makes date order clear in every preview.
function regionExamples(tag: string | null): {date: string; number: string} | null {
    const clean = tag?.trim();
    if (!clean) return null;
    try {
        const dateStr = new Date(Date.UTC(2026, 9, 15)).toLocaleDateString(clean, {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            timeZone: 'UTC'
        });
        const amountStr = (1234.5).toLocaleString(clean, {
            minimumFractionDigits: 2
        });
        return {date: dateStr, number: amountStr};
    } catch {
        return null;
    }
}

function describeRegionExample(tag: string): string | null {
    const examples = regionExamples(tag);
    return examples ? `${examples.date} · ${examples.number}` : null;
}

// The one language this product ships, named the same way every other
// picker on this screen names its options: live from the runtime table, not
// a hardcoded string.
const LANGUAGE_NAME = displayName('en', 'language') ?? 'English';
const languageGroups: DropdownGroup[] = [
    {label: 'Language', items: [{value: 'en', label: LANGUAGE_NAME}]}
];

const fields = computed<OrgDefaultField[]>(() => [
    {
        key: 'localeDefault',
        label: 'Date & number format',
        icon: 'fas fa-globe',
        hint: 'Uses your browser’s regional format.',
        searchable: true,
        groups: regionGroups.value,
        describe: describeRegionExample
    },
    {
        key: 'currencyDefault',
        label: 'Currency',
        icon: 'fas fa-coins',
        hint: 'Tariffs keep their own currency.',
        searchable: true,
        groups: currencyGroups.value
    },
    {
        key: 'unitSystemDefault',
        label: 'Unit system',
        icon: 'fas fa-ruler',
        hint: '',
        searchable: false,
        groups: unitSystemGroups
    },
    {
        key: 'timezoneDefault',
        label: 'Timezone',
        icon: 'fas fa-clock',
        hint: 'Default timezone for reports.',
        searchable: true,
        groups: timezoneGroups.value
    }
]);

const countryControl = ref<HTMLElement | null>(null);
const savedCountry = ref<string | null>(null);
const pickedCountry = ref<string | null>(null);
const countryDialogOpen = ref(false);
const includeRegionalSettings = ref(false);
const countrySaveError = ref('');

function countryName(code: string | null): string {
    return code ? displayName(code, 'region') ?? code : 'Not set';
}

const countryGroups = computed<DropdownGroup[]>(() => {
    const items = listKnownCountries().map((country) => ({value: country.code, label: country.name}));
    if (savedCountry.value && !items.some((item) => item.value === savedCountry.value)) {
        items.push({value: savedCountry.value, label: countryName(savedCountry.value)});
    }
    return [{label: 'Country', items}];
});

function pickCountry(code: string): void {
    if (!canEdit.value || saving.value || !loaded.value || code === savedCountry.value) return;
    pickedCountry.value = code;
    includeRegionalSettings.value = false;
    countrySaveError.value = '';
    countryControl.value?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    countryDialogOpen.value = true;
}

function cancelCountry(): void {
    if (saving.value) return;
    countryDialogOpen.value = false;
    pickedCountry.value = savedCountry.value;
    includeRegionalSettings.value = false;
    countrySaveError.value = '';
}

const countryChanges = computed(() => {
    const defaults = pickedCountry.value ? resolveCountryDefaults(pickedCountry.value) : null;
    if (!defaults) return [];
    const suggestions = [
        {key: 'localeDefault' as const, label: 'Date & number format', value: defaults.locale},
        {key: 'currencyDefault' as const, label: 'Currency', value: defaults.suggestedCurrency},
        {key: 'unitSystemDefault' as const, label: 'Units', value: defaults.measurementSystem}
    ];
    return suggestions.filter(({key, value}) => selected[key] !== value);
});

const countryReviewRows = computed(() => countryChanges.value.flatMap((change) => {
    if (change.key === 'localeDefault') {
        const current = regionExamples(selected.localeDefault);
        const next = regionExamples(change.value);
        return [
            {key: 'dateFormat', label: 'Date format', current: current?.date ?? 'Not set', next: next?.date ?? 'Unavailable'},
            {key: 'numberFormat', label: 'Number format', current: current?.number ?? 'Not set', next: next?.number ?? 'Unavailable'}
        ];
    }
    return [{
        key: change.key,
        label: change.label,
        current: regionalValue(change.key, selected[change.key]),
        next: regionalValue(change.key, change.value)
    }];
}));

function regionalValue(key: DefaultKey, value: string | null): string {
    if (!value) return 'Not set';
    if (key === 'unitSystemDefault') return value === 'metric' ? 'Metric' : 'Imperial';
    return value;
}

async function saveCountry(): Promise<void> {
    if (!canEdit.value || saving.value || !loaded.value || !pickedCountry.value) return;
    const patch: OrganizationProfilePatch = {countryCode: pickedCountry.value};
    if (includeRegionalSettings.value) {
        for (const change of countryChanges.value) {
            if (change.key === 'unitSystemDefault') {
                patch.unitSystemDefault = change.value === 'metric' ? 'metric' : 'imperial';
            } else {
                patch[change.key] = change.value;
            }
        }
    }
    saving.value = true;
    countrySaveError.value = '';
    try {
        const profile = await organization.setProfile(patch);
        if (!profile) {
            countrySaveError.value = organization.error ?? 'Could not save changes. Try again.';
            return;
        }
        applyProfile(profile);
        countryDialogOpen.value = false;
        toast.success(includeRegionalSettings.value ? 'Organization settings updated' : 'Country updated');
    } finally {
        saving.value = false;
    }
}

function resolvedHint(field: OrgDefaultField): string {
    return field.describe?.(drafts[field.key]) ?? field.hint;
}

function applyProfile(profile: OrganizationProfile): void {
    if (profile.timezoneDefault) extraZones.value = [profile.timezoneDefault];
    const region = profile.localeDefault ? regionCodeOf(profile.localeDefault) : null;
    if (region) extraRegions.value = [region];
    savedCountry.value = profile.countryCode ?? null;
    pickedCountry.value = savedCountry.value;
    for (const field of fields.value) {
        const value = profile[field.key] ?? null;
        selected[field.key] = value;
        drafts[field.key] = value ?? '';
    }
}

async function load(): Promise<void> {
    loaded.value = false;
    loadFailed.value = false;
    const profile = await organization.refetchProfile();
    if (!profile) {
        loadFailed.value = true;
        return;
    }
    applyProfile(profile);
    loaded.value = true;
}

async function commit(field: OrgDefaultField, raw: string): Promise<void> {
    if (!canEdit.value || saving.value || !loaded.value) return;
    const next = raw === UNSET || !raw.trim() ? null : raw.trim();
    if (next === selected[field.key]) return;
    const previous = selected[field.key];
    selected[field.key] = next;
    drafts[field.key] = next ?? '';
    saving.value = true;
    const patch: OrganizationProfilePatch = field.key === 'unitSystemDefault'
        ? {unitSystemDefault: next === null ? null : next === 'metric' ? 'metric' : 'imperial'}
        : {[field.key]: next};
    try {
        const profile = await organization.setProfile(patch);
        if (profile) {
            applyProfile(profile);
            toast.success(`${field.label} updated`);
        } else {
            selected[field.key] = previous;
            drafts[field.key] = previous ?? '';
            toast.error(`Could not update ${field.label.toLowerCase()}`);
        }
    } finally {
        saving.value = false;
    }
}

watch(() => organization.profile, (profile) => {
    if (profile && loaded.value && !saving.value && !countryDialogOpen.value) applyProfile(profile);
});

onMounted(load);
</script>

<style scoped>
.org-panel {
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-lg);
    background-color: var(--color-surface-1);
    overflow: hidden;
    margin-top: var(--gap-sm);
}
.org-panel__head {
    padding: var(--gap-sm) var(--gap-md);
    min-height: var(--touch-target-min);
    border-bottom: 1px solid var(--color-border-default);
    background-color: var(--color-surface-2);
}
.org-panel__title {
    font-size: var(--type-body);
    font-weight: var(--font-bold);
    color: var(--color-text-primary);
}
.org-panel__field {
    padding: var(--gap-sm) var(--gap-md);
}
.org-panel__field + .org-panel__field {
    border-top: 1px solid var(--color-border-default);
}
.org-panel__row {
    gap: var(--gap-md);
}
.org-panel__row-label {
    min-height: var(--touch-target-min);
    gap: var(--gap-xs);
    font-size: var(--type-body);
    font-weight: var(--font-semibold);
    color: var(--color-text-primary);
}
.org-panel__row-label i {
    width: var(--icon-size-md);
    text-align: center;
    color: var(--color-text-secondary);
}
.org-panel__control {
    width: 28rem;
    max-width: 100%;
    flex: 0 0 auto;
}
.org-panel__hint {
    font-size: var(--type-body);
    color: var(--color-text-tertiary);
    margin-top: var(--gap-2xs);
    max-width: var(--prose-max-width);
}
@media (max-width: 768px) {
    .org-panel__row {
        flex-direction: column;
        align-items: stretch;
        gap: var(--gap-xs);
    }
    .org-panel__row-label {
        min-height: auto;
    }
    .org-panel__control {
        width: 100%;
    }
    .org-panel__field {
        padding: var(--gap-sm);
    }
    .org-panel__head {
        padding: var(--gap-sm);
    }
}
.org-panel__error {
    color: var(--color-danger-text);
    padding: var(--gap-sm);
}
</style>
