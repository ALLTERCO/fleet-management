<template>
    <div class="config-preview grid">
        <section v-for="section in sections" :key="section.name" :data-component="section.name" class="config-preview__section">
            <h4 :title="section.name">{{ section.label }}</h4>
            <dl class="config-preview__values flex flex-col">
                <div v-for="row in section.rows" :key="row.path" :data-field="row.path" class="config-preview__row grid">
                    <dt :title="row.path">{{ row.label }}</dt>
                    <dd>{{ row.value }}</dd>
                </div>
            </dl>
        </section>
    </div>
</template>
<script setup lang="ts">
import {computed} from 'vue';

import {configurationComponentKey} from '@/helpers/configurationEditor';

import type {
    ConfigurationCatalogComponent,
    ConfigurationCatalogField
} from '@api/device';

const props = defineProps<{
    config: Record<string, unknown>;
    catalog?: readonly ConfigurationCatalogComponent[];
}>();
interface PreviewRow {
    path: string;
    label: string;
    value: string;
}
function readableName(value: string): string {
    return value
        .replace(/([a-z\d])([A-Z])/g, '$1 $2')
        .replace(/[_-]/g, ' ')
        .replace(/^./, (letter) => letter.toUpperCase());
}
function rows(
    value: unknown,
    fields: ReadonlyMap<string, ConfigurationCatalogField>,
    path = 'Value'
): PreviewRow[] {
    const field = fields.get(path);
    const label = field?.label ?? path.split('.').map(readableName).join(' · ');
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value);
        if (entries.length)
            return entries.flatMap(([key, nested]) =>
                rows(nested, fields, path === 'Value' ? key : `${path}.${key}`)
            );
        return [{path, label, value: Array.isArray(value) ? '[]' : '{}'}];
    }
    return [
        {
            path,
            label,
            value:
                value === null
                    ? 'Clear value'
                    : value === true
                      ? 'Enabled'
                      : value === false
                        ? 'Disabled'
                        : value === ''
                          ? 'Empty'
                          : typeof value === 'string' &&
                              field?.schema.enum?.includes(value)
                            ? readableName(value)
                            : String(value)
        }
    ];
}
const sections = computed(() =>
    Object.entries(props.config)
        .filter(([name]) => name !== 'name' && name !== '__meta')
        .map(([name, value]) => {
            const key = configurationComponentKey(name);
            const component = props.catalog?.find(
                (entry) => entry.key === key || entry.aliases.includes(key)
            );
            const id = name.includes(':')
                ? name.slice(name.indexOf(':') + 1)
                : '';
            return {
                name,
                label: `${component?.label ?? readableName(key)}${id ? ` ${id}` : ''}`,
                rows: rows(
                    value,
                    new Map(
                        component?.fields.map((field) => [field.path, field])
                    )
                )
            };
        })
);
</script>
<style scoped>
.config-preview {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
    gap: var(--gap-md);
    font-size: var(--type-body);
}
.config-preview__section {
    container-type: inline-size;
    min-width: 0;
    padding: var(--gap-md);
    background: var(--color-surface-2);
    border: 1px solid var(--color-border-medium);
    border-radius: var(--radius-lg);
    box-shadow: var(--card-shadow-contact);
}
.config-preview__section h4 {
    color: var(--color-text-primary);
    font-weight: var(--font-semibold);
    margin-bottom: var(--gap-sm);
}
.config-preview__values {
    gap: var(--gap-sm);
}
.config-preview__row {
    grid-template-columns: minmax(0, 1fr) fit-content(52%);
    gap: var(--gap-2xs) var(--gap-sm);
    align-items: baseline;
}
.config-preview__values dt {
    color: var(--color-text-secondary);
    overflow-wrap: anywhere;
}
.config-preview__values dd {
    color: var(--color-text-primary);
    font-weight: var(--font-medium);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    text-align: right;
}
@media (max-width: 480px) {
    .config-preview__section {
        padding: var(--gap-sm);
    }
}
@container (max-width: 13rem) {
    .config-preview__row {
        grid-template-columns: minmax(0, 1fr);
    }
    .config-preview__values dd {
        text-align: left;
    }
}
</style>
