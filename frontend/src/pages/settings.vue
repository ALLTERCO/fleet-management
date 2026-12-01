<template>
    <div class="h-full flex flex-col settings-page">
        <h2 class="sr-only">Settings</h2>
        <header class="settings-shell__topbar">
            <h1 class="dp-header__title">{{ activeTitle }}</h1>
            <GlobalSearch />
            <AlertBell />
            <PageTopMenu />
        </header>
        <div class="settings-shell">
            <details class="settings-shell__navigation" :open="navigationOpen" @toggle="navigationOpen = ($event.target as HTMLDetailsElement).open">
                <summary class="settings-shell__mobile-toggle flex items-center justify-between">
                    Settings <i class="fas fa-chevron-down" aria-hidden="true" />
                </summary>
                <nav class="settings-shell__nav" aria-label="Settings sections">
                    <div class="search-pill">
                        <i class="fas fa-search search-pill__icon" aria-hidden="true" />
                        <input
                            v-model="navQuery"
                            type="search"
                            class="search-pill__input"
                            placeholder="Search settings"
                            aria-label="Search settings sections"
                        />
                    </div>
                    <div class="settings-shell__list">
                        <p
                            v-if="navQuery && !filteredNavGroups.length"
                            class="settings-shell__no-match"
                        >
                            No settings match "{{ navQuery }}".
                        </p>
                        <div
                            v-for="group in filteredNavGroups"
                            :key="group.label"
                            class="settings-shell__group"
                        >
                            <button
                                type="button"
                                class="settings-shell__label"
                                :aria-expanded="!isGroupCollapsed(group.label)"
                                @click="toggleGroup(group.label)"
                            >
                                <span>{{ group.label }}</span>
                                <i
                                    class="fas fa-chevron-down settings-shell__chevron"
                                    :class="{
                                        'settings-shell__chevron--collapsed':
                                            isGroupCollapsed(group.label)
                                    }"
                                    aria-hidden="true"
                                />
                            </button>
                            <template
                                v-for="item in isGroupCollapsed(group.label)
                                    ? []
                                    : group.items"
                                :key="item.path"
                            >
                                <a
                                    v-if="item.external"
                                    :href="item.path"
                                    target="_blank"
                                    rel="noopener"
                                    class="settings-shell__item settings-nav-link"
                                >
                                    <i :class="item.icon" aria-hidden="true" />
                                    <span>{{ item.label }}<small v-if="item.product" class="settings-shell__product">{{ item.product }}</small></span>
                                    <i
                                        class="fas fa-arrow-up-right-from-square settings-shell__external"
                                        aria-hidden="true"
                                    />
                                </a>
                                <RouterLink
                                    v-else
                                    :to="item.path"
                                    class="settings-shell__item settings-nav-link"
                                    :class="{
                                        'settings-shell__item--active': isActive(item.path)
                                    }"
                                    :aria-current="isActive(item.path) ? 'page' : undefined"
                                    @click="navigationOpen = wideLayout"
                                >
                                    <i :class="item.icon" aria-hidden="true" />
                                    <span>{{ item.label }}<small v-if="item.product" class="settings-shell__product">{{ item.product }}</small></span>
                                    <i v-if="item.path === '/settings/branding'" class="fas fa-chevron-right settings-shell__external" aria-hidden="true" />
                                </RouterLink>
                            </template>
                        </div>
                    </div>
                </nav>
            </details>
            <div class="settings-shell__content">
                <RouterView v-slot="{Component}">
                    <Transition name="tab-fade">
                        <component :is="Component" :key="$route.path" />
                    </Transition>
                </RouterView>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import {useMediaQuery} from '@vueuse/core';
import {computed, provide, ref, watch} from 'vue';
import {useRoute} from 'vue-router';

import AlertBell from '@/components/core/AlertBell.vue';
import GlobalSearch from '@/components/core/GlobalSearch.vue';
import PageTopMenu from '@/components/core/PageTopMenu.vue';
import {monitoringClusterForPath} from '@/helpers/monitoringNavigation';
import {matchSearch} from '@/helpers/searchMatch';
import {
    canOpenSettingsPage,
    SETTINGS_NAV_GROUPS,
    settingsNavCandidate,
    settingsPageVisible
} from '@/helpers/settingsNavigation';
import {useAuthStore} from '@/stores/auth';

import type {RouteTab} from '@/types/page-template';

const wideLayout = useMediaQuery('(min-width: 768px)');
const navigationOpen = ref(wideLayout.value);
watch(wideLayout, (wide) => { navigationOpen.value = wide; });
const route = useRoute();
const authStore = useAuthStore();

// Same page-access registry as router/nav — hidden items stay hidden.
const navGroups = computed(() => {
    const canOpenPage = canOpenSettingsPage(authStore);
    return SETTINGS_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) =>
            settingsPageVisible(item, canOpenPage)
        )
    })).filter((group) => group.items.length > 0);
});

const allNavPaths = computed(() =>
    navGroups.value.flatMap((group) =>
        group.items.filter((item) => !item.external).map((item) => item.path)
    )
);

// Sidebar search — a query shows every match and overrides folding while it
// is set. Matching is shared with every other search box in the app.
const navQuery = ref('');

const filteredNavGroups = computed(() => {
    const query = navQuery.value.trim();
    if (!query) return navGroups.value;
    return navGroups.value
        .map((group) => ({
            ...group,
            // Filter, never re-rank. A sidebar is ordered on purpose, and a
            // page a person knows must not move under their hand mid-search.
            items: group.items.filter(
                (item) =>
                    matchSearch(query, settingsNavCandidate(item, group)) !==
                    null
            )
        }))
        .filter((group) => group.items.length > 0);
});

// Fold state persists like the device-settings sidebar does.
const GROUPS_COLLAPSED_KEY = 'fm.settings.collapsed-groups';
function loadCollapsedGroups(): Set<string> {
    try {
        const raw = localStorage.getItem(GROUPS_COLLAPSED_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return new Set(
            Array.isArray(parsed)
                ? parsed.filter((v): v is string => typeof v === 'string')
                : []
        );
    } catch {
        return new Set();
    }
}
const collapsedGroups = ref<Set<string>>(loadCollapsedGroups());

function isGroupCollapsed(label: string): boolean {
    // A search shows every match — folding only applies while browsing.
    if (navQuery.value.trim()) return false;
    return collapsedGroups.value.has(label);
}

function toggleGroup(label: string): void {
    const next = new Set(collapsedGroups.value);
    if (next.has(label)) {
        next.delete(label);
    } else {
        next.add(label);
    }
    collapsedGroups.value = next;
    try {
        localStorage.setItem(GROUPS_COLLAPSED_KEY, JSON.stringify([...next]));
    } catch {
        // Storage refused (private mode) — only the fold preference is lost.
    }
}

// Navigating to a page (deep link, redirect) unfolds its group so the
// active item is never hidden.
watch(
    () => route.path,
    () => {
        const group = navGroups.value.find((g) =>
            g.items.some((item) => !item.external && isActive(item.path))
        );
        if (group && collapsedGroups.value.has(group.label)) {
            toggleGroup(group.label);
        }
    },
    {immediate: true}
);

function isActive(path: string): boolean {
    // Monitoring routes belong to a cluster; only its sidebar item lights.
    const owner = monitoringClusterForPath(route.path);
    if (owner) return path === owner.path;
    if (route.path === path) return true;
    if (!route.path.startsWith(`${path}/`)) return false;
    // Longest matching item wins, so "Alerts" does not light up on /rules.
    return !allNavPaths.value.some(
        (other) =>
            other !== path &&
            other.length > path.length &&
            (route.path === other || route.path.startsWith(`${other}/`))
    );
}

// Topbar title follows the active sidebar item, like every page header.
const activeTitle = computed(() => {
    for (const group of navGroups.value) {
        const hit = group.items.find(
            (item) => !item.external && isActive(item.path)
        );
        if (hit) return hit.title ?? hit.label;
    }
    return 'Settings';
});

// Sub-pages still inject this for their PageTemplate — empty means no tab
// row renders; the shell sidebar is the only navigation now.
provide('settingsTabs', computed<RouteTab[]>(() => []));
// The shell owns the topbar (title, bell, user menu) — sub-pages skip theirs.
provide('settingsShellChrome', true);
</script>

<style scoped>
.settings-page {
    padding: 0 var(--gap-md) var(--gap-md);
}

/* Same bar as PageTemplate's pt-topbar — title left, bell + user right. */
.settings-shell__topbar {
    display: flex;
    align-items: center;
    gap: var(--gap-md);
    padding: var(--gap-xs) var(--gap-xs) 0;
}

.settings-shell__topbar .dp-header__title {
    flex: 1 1 auto;
}

/* One frosted surface for the whole settings area — same glass recipe as
   GlassShell tier 1, with the nav and content as columns inside it. */
.settings-shell {
    display: grid;
    min-height: 0;
    flex: 1;
    margin-top: var(--gap-xs);
    grid-template-columns: minmax(15rem, 20%) minmax(0, 1fr);
    overflow: hidden;
    border: var(--space-px) solid var(--glass-border);
    border-radius: var(--radius-lg);
    background: var(--glass-1-bg);
    backdrop-filter: var(--glass-1-filter);
    box-shadow: inset 0 1px 0 var(--glass-highlight);
}

.settings-shell__navigation { min-width: 0; min-height: 0; overflow-y: auto; }
.settings-shell__mobile-toggle { display: none; }
.settings-shell__product { display: block; color: var(--color-text-secondary); font-size: var(--type-caption); font-weight: var(--font-normal); }
.settings-shell__nav {
    display: flex;
    flex-direction: column;
    gap: var(--gap-md);
    padding: var(--gap-sm);
    border-right: var(--space-px) solid var(--color-border-subtle);
    min-height: 100%;
}

/* The pill fills a toolbar's spare width; in this column that same
   rule made it grow downwards and drag its centred icon with it. */
.settings-shell__nav .search-pill {
    flex: 0 0 auto;
}

/* Only the list scrolls, so the search stays put and nothing passes
   behind it. */
.settings-shell__list {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    gap: var(--gap-md);
    /* Room for focus rings at the edges, without moving the items. */
    margin-inline: calc(-1 * var(--space-1));
    padding-inline: var(--space-1);
    overflow-y: auto;
}

.settings-shell__group {
    display: flex;
    flex-direction: column;
    gap: var(--gap-xs);
}

/* Hairline between groups — the eyebrow below marks the section start. */
.settings-shell__group + .settings-shell__group {
    padding-top: var(--gap-sm);
    border-top: 1px solid var(--divider-hairline);
}

.settings-shell__no-match {
    margin: 0;
    padding: var(--space-2) var(--gap-xs);
    color: var(--color-text-tertiary);
    font-size: var(--type-caption);
}

/* Group header — a caps eyebrow, and a real button: click folds the
   group away. */
.settings-shell__label {
    display: flex;
    align-items: center;
    gap: var(--gap-xs);
    min-height: var(--touch-target-min);
    padding: var(--space-1) var(--gap-xs);
    border-radius: var(--radius-md);
    color: var(--color-text-tertiary);
    font-size: var(--type-caption);
    font-weight: var(--font-semibold);
    letter-spacing: var(--tracking-caps);
    text-transform: uppercase;
    text-align: left;
    cursor: pointer;
    transition:
        background-color var(--motion-hover),
        color var(--motion-hover);
}

.settings-shell__label:hover {
    background: var(--state-hover-bg);
    color: var(--color-text-secondary);
}

.settings-shell__chevron {
    margin-left: auto;
    color: var(--color-text-quaternary);
    font-size: var(--icon-size-xs);
    transition: transform var(--duration-fast) var(--ease-default);
}

.settings-shell__chevron--collapsed {
    transform: rotate(-90deg);
}

.settings-shell__item {
    display: grid;
    min-height: var(--touch-target-min);
    grid-template-columns: var(--icon-size-xl) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--gap-sm);
    padding: var(--gap-xs) var(--gap-sm);
    border-radius: var(--radius-lg);
    color: var(--color-text-secondary);
    font-size: var(--type-body);
    font-weight: var(--font-semibold);
    text-decoration: none;
    transition:
        background-color var(--duration-fast) var(--ease-default),
        color var(--duration-fast) var(--ease-default);
}

.settings-shell__item:hover {
    background: var(--color-surface-2);
    color: var(--color-text-primary);
}

.settings-shell__item--active {
    background: var(--color-primary-subtle);
    color: var(--color-text-primary);
}

.settings-shell__item > i:first-child {
    display: grid;
    width: var(--icon-size-xl);
    height: var(--icon-size-xl);
    place-items: center;
    border: var(--space-px) solid var(--color-border-medium);
    border-radius: var(--radius-full);
    color: var(--color-text-tertiary);
    font-size: var(--icon-size-xs);
}

.settings-shell__item--active > i:first-child {
    border-color: rgba(var(--color-primary-rgb), 0.5);
    color: var(--color-primary-text);
}

.settings-shell__external {
    color: var(--color-text-quaternary);
    font-size: var(--icon-size-xs);
}

.settings-shell__content {
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
}

/* Sub-pages wrap themselves in their own GlassShell (via PageTemplate).
   Inside the one big glass container that inner panel goes flat — no
   glass-in-glass, no double border. */
.settings-shell__content :deep(.pt-content.gs) {
    margin: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
}

@media (max-width: 767px) {
    .settings-page {
        padding: var(--gap-sm);
    }

    .settings-shell {
        display: block;
        overflow-y: auto;
    }

    .settings-shell__navigation { overflow: visible; }
    .settings-shell__mobile-toggle { display: flex; min-height: var(--touch-target-min); padding: var(--gap-sm); cursor: pointer; color: var(--color-text-primary); font-weight: var(--font-semibold); }
    .settings-shell__mobile-toggle:focus-visible { outline: var(--space-0-5) solid var(--color-border-focus); outline-offset: calc(-1 * var(--space-0-5)); }
    .settings-shell__mobile-toggle::marker { content: ''; }
    .settings-shell__mobile-toggle::-webkit-details-marker { display: none; }
    .settings-shell__content { overflow: visible; }
    .settings-shell__topbar { flex-wrap: wrap; }
    .settings-shell__topbar .dp-header__title { min-width: 0; overflow-wrap: anywhere; }
    .settings-shell__nav {
        border-right: none;
        border-bottom: var(--space-px) solid var(--color-border-subtle);
    }
}
</style>
