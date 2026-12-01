<template>
    <details class="settings-panel" :open="open">
        <summary class="settings-panel__heading flex items-center justify-between">
            <span>{{ title }}</span>
            <i class="fas fa-chevron-down" aria-hidden="true" />
        </summary>
        <div class="settings-panel__body flex flex-col"><slot /></div>
    </details>
</template>

<script setup lang="ts">
withDefaults(defineProps<{title: string; open?: boolean}>(), {open: false});
</script>

<style scoped>
.settings-panel {
    min-width: 0;
    border: var(--space-px) solid var(--color-border-default);
    border-radius: var(--radius-lg);
    background: var(--color-surface-1);
}
.settings-panel__heading {
    min-height: var(--touch-target-min);
    padding: var(--gap-sm);
    gap: var(--gap-sm);
    border-radius: inherit;
    background: var(--color-surface-2);
    color: var(--color-text-primary);
    font-size: var(--type-body);
    font-weight: var(--font-semibold);
    cursor: pointer;
    list-style: none;
}
.settings-panel__heading::-webkit-details-marker { display: none; }
.settings-panel__heading:hover { background: var(--color-surface-3); }
.settings-panel__heading:active { background: var(--state-active-bg); }
.settings-panel__heading:focus-visible { outline: var(--space-0-5) solid var(--color-border-focus); outline-offset: var(--space-0-5); }
.settings-panel__heading i { font-size: var(--icon-size-xs); }
.settings-panel[open] > .settings-panel__heading i { transform: rotate(180deg); }
.settings-panel__body { padding: var(--gap-sm); gap: var(--gap-md); min-width: 0; }
</style>
