<template>
    <div class="configuration-editor flex flex-col gap-4" :aria-busy="loading">
        <p v-if="loading" role="status">Loading configuration fields...</p>
        <div v-else-if="catalogError" role="alert" class="configuration-error">
            <p>{{ catalogError }}</p>
            <Button type="blue-hollow" @click="$emit('retry')">Retry loading fields</Button>
        </div>
        <template v-else>
            <Input v-if="!readonly" label="Configuration name" :model-value="String(modelValue.name ?? '')" :disabled="disabled" @update:model-value="value => write('name', value)" />
            <div v-if="issues.length" role="alert" class="configuration-error" tabindex="-1">
                <p>Review these settings before saving:</p>
                <ul><li v-for="issue in issues" :key="issue.field + issue.code" :data-error-code="issue.code">{{ issue.field }}: {{ issue.error }}</li></ul>
            </div>
            <div v-if="showModeToggle" class="flex gap-2" role="group" aria-label="Configuration editor mode">
                <Button :type="editorMode === 'structured' ? 'blue' : 'blue-hollow'" :disabled="disabled" @click="editorMode = 'structured'">Fields</Button>
                <Button :type="editorMode === 'json' ? 'blue' : 'blue-hollow'" :disabled="disabled" @click="editorMode = 'json'">Native JSON</Button>
            </div>
            <p v-if="localErrors.json && editorMode !== 'json'" role="alert" class="configuration-error">{{ localErrors.json }} Return to JSON to correct it.</p>
            <template v-if="editorMode === 'json'">
                <FormField label="Native configuration JSON" :field-id="`${uniqueId}-native-json`" :error="localErrors.json">
                    <textarea class="form-input configuration-json w-full" :id="`${uniqueId}-native-json`" :value="jsonDraft" :disabled="readonly || disabled" rows="16" aria-label="Native configuration JSON" @input="editJson" />
                </FormField>
            </template>
            <template v-else>
                <div class="flex flex-col gap-2">
                    <Dropdown :groups="componentGroups" :default="selectedKey" label="Component" aria-label="Component" placeholder="Choose a component" searchable :disabled="!componentGroups.length" @selected="value => selectComponent(String(value))" />
                    <div class="flex flex-wrap items-center justify-between gap-x-4">
                        <p class="configuration-hint">Checked settings are applied. Others stay unchanged.</p>
                        <details class="configuration-help">
                            <summary>How this works</summary>
                            <p class="configuration-hint">Choose a component, then check the settings to include. Device and firmware compatibility is checked when applying. Component IDs must match the target device.</p>
                        </details>
                    </div>
                </div>
                <p v-if="!componentGroups.length" class="configuration-hint">No component settings included.</p>
                <p v-else-if="!activeInstance" class="configuration-hint">Choose a component to view its settings.</p>
                <section v-for="instance in activeInstance ? [activeInstance] : []" :key="selectedKey" class="flex flex-col gap-4" :aria-label="instanceTitle(instance)">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h3 class="configuration-heading">{{ instanceTitle(instance) }}</h3>
                        <Button v-if="!readonly && hasStoredInstance" type="red" size="sm" :disabled="disabled" @click="removeComponent(instance.key)">Remove settings</Button>
                    </div>
                    <div v-if="selectedComponent?.indexed" class="flex flex-col gap-2">
                        <div class="flex flex-wrap gap-2" role="group" aria-label="Component instances">
                            <button v-for="savedInstance in componentInstances" :key="savedInstance.key" type="button" class="configuration-instance" :aria-pressed="instance.key === savedInstance.key" @click="selectInstance(savedInstance.key)">{{ instanceLabel(savedInstance) }}</button>
                            <span v-if="!newInstance && !hasStoredInstance" class="configuration-instance">{{ instanceLabel(instance) }}</span>
                            <button v-if="!readonly && (componentInstances.length || !newInstance)" type="button" class="configuration-instance" :aria-pressed="newInstance" @click="startInstance">New instance</button>
                        </div>
                        <div v-if="newInstance && !readonly" class="configuration-instance-id">
                            <Input label="Component ID" type="number" :min="0" :step="1" :model-value="instanceId" :disabled="disabled" placeholder="Enter ID" :error="instanceId && !validInstanceId ? 'Enter a whole number from 0 to 2147483647.' : ''" @update:model-value="value => instanceId = String(value)" />
                            <p v-if="!instanceId" class="configuration-hint mt-1">Enter the target ID to choose settings.</p>
                        </div>
                    </div>
                    <p v-if="!instance.component || !instance.component.reviewed" class="configuration-hint">Native settings. Edit in Native JSON; the device validates these values.</p>
                    <div class="configuration-settings flex flex-col gap-4">
                    <template v-if="instance.component">
                        <section v-for="section in sections(instance)" :key="section" class="flex flex-col" role="group" :aria-label="section">
                            <h4 class="configuration-section-heading">{{ section }}</h4>
                            <div v-for="field in sectionFields(instance, section)" :key="field.path" class="configuration-field grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1" :data-field="field.path">
                                <div class="flex items-start gap-1 min-w-0">
                                    <Checkbox v-if="!readonly" :aria-label="`Include ${field.label}`" :model-value="included(instance.key, field.path)" :disabled="disabled || !canEditInstance || (!!lockedBy(instance, field) && !included(instance.key, field.path))" @update:model-value="value => includeField(instance.key, field, value)">{{ field.label }}</Checkbox>
                                    <span v-else class="configuration-field-label">{{ field.label }}</span>
                                    <button type="button" class="configuration-help-button flex items-center justify-center shrink-0" :aria-label="`Help for ${field.label}`" :aria-expanded="helpField === field.path" :aria-controls="fieldId(instance.key, field.path, 'help')" @click="helpField = helpField === field.path ? '' : field.path"><i class="fas fa-circle-info" aria-hidden="true" /></button>
                                </div>
                                <FormField v-if="readonly || included(instance.key, field.path)" :key="fullPath(instance.key, field.path)" :field-id="fieldId(instance.key, field.path, 'value')" :error="fieldError(instance.key, field.path)">
                                    <span v-if="readonly" class="configuration-value">{{ displayValue(instance.key, field) }}</span>
                                    <div v-else class="flex flex-col gap-1">
                                        <template v-if="valueOf(instance.key, field.path) !== null">
                                            <Dropdown v-if="enumValues(field).length" :options="enumValues(field)" :default="scalarValue(instance.key, field)" :aria-label="field.label" :disabled="disabled || !!lockedBy(instance, field)" placeholder="Select value" @selected="value => write(fullPath(instance.key, field.path), value)" />
                                            <Checkbox v-else-if="fieldType(field) === 'boolean'" :aria-label="field.label" :model-value="valueOf(instance.key, field.path) === true" :disabled="disabled || !!lockedBy(instance, field)" @update:model-value="value => write(fullPath(instance.key, field.path), value)">{{ valueOf(instance.key, field.path) === true ? 'On' : 'Off' }}</Checkbox>
                                            <div v-else-if="['string', 'number', 'integer'].includes(fieldType(field))" class="flex items-center gap-2">
                                                <div class="min-w-0 flex-1"><Input :label="field.label" label-hidden :type="inputType(field)" :min="field.schema.minimum" :max="field.schema.maximum" :step="fieldType(field) === 'integer' ? 1 : 'any'" :maxlength="field.schema.maxLength" :disabled="disabled || !!lockedBy(instance, field)" :model-value="inputValue(instance.key, field)" @update:model-value="value => writeScalar(instance.key, field, value)" /></div>
                                                <span v-if="field.schema.unit" class="configuration-hint">{{ field.schema.unit }}</span>
                                            </div>
                                            <textarea v-else class="form-input configuration-json w-full" :id="fieldId(instance.key, field.path, 'value')" :aria-label="field.label" :aria-invalid="!!fieldError(instance.key, field.path)" rows="3" :disabled="disabled || !!lockedBy(instance, field)" :value="complexDraft(instance.key, field.path)" @input="event => writeComplex(instance.key, field.path, event)" />
                                        </template>
                                        <Checkbox v-if="nullable(field)" :aria-label="field.resetLabel ?? `Clear ${field.label}`" :model-value="valueOf(instance.key, field.path) === null" :disabled="disabled || !!lockedBy(instance, field)" @update:model-value="value => write(fullPath(instance.key, field.path), value ? null : initialValue(field))">{{ field.resetLabel ?? `Clear ${field.label}` }}</Checkbox>
                                    </div>
                                </FormField>
                                <span v-else class="configuration-unchanged">Unchanged</span>
                                <p v-if="lockedBy(instance, field)" class="configuration-hint md:col-span-2">{{ lockedBy(instance, field) }}</p>
                                <p v-if="helpField === field.path" :id="fieldId(instance.key, field.path, 'help')" class="configuration-hint md:col-span-2">{{ fieldHint(field) }}</p>
                            </div>
                        </section>
                        <p v-if="readonly && !sections(instance).length" class="configuration-hint">No editable settings included.</p>
                    </template>
                    <details v-if="hasStoredInstance" data-native-settings><summary>Native settings</summary><pre class="configuration-json">{{ preservedSettings(instance) }}</pre></details>
                    </div>
                </section>
            </template>
        </template>
    </div>
</template>

<script setup lang="ts">
import {computed, reactive, ref, useId, watch} from 'vue';

import {configurationComponentKey, configurationValue, editConfigurationValue} from '@/helpers/configurationEditor';

import Button from './Button.vue';
import Checkbox from './Checkbox.vue';
import Dropdown from './Dropdown.vue';
import FormField from './FormField.vue';
import Input from './Input.vue';

import type {ConfigurationCatalogComponent, ConfigurationCatalogField, ConfigurationValidationResult} from '@api/device';

type CatalogField = ConfigurationCatalogField;
type Instance = {key: string; component?: ConfigurationCatalogComponent};
const props = withDefaults(defineProps<{
    modelValue: Record<string, unknown>;
    catalog: readonly ConfigurationCatalogComponent[];
    readonly?: boolean;
    disabled?: boolean;
    loading?: boolean;
    catalogError?: string;
    mode?: 'structured' | 'json';
    showModeToggle?: boolean;
    issues?: ConfigurationValidationResult['issues'];
}>(), {readonly: false, disabled: false, loading: false, catalogError: '', mode: 'structured', showModeToggle: false, issues: () => []});
const emit = defineEmits<{'update:modelValue': [value: Record<string, unknown>]; valid: [value: boolean]; retry: []}>();
const uniqueId = useId();
const selectedKey = ref('');
const storedInstanceKey = ref('');
const instanceId = ref('');
const newInstance = ref(false);
const helpField = ref('');
const jsonDraft = ref('');
const editorMode = ref(props.mode);
const localErrors = reactive<Record<string, string>>({});
const complexDrafts = reactive<Record<string, string>>({});
const selectedComponent = computed(() => props.catalog.find(component => component.key === selectedKey.value));
const instances = computed<Instance[]>(() => Object.keys(props.modelValue).filter(key => key !== 'name' && key !== '__meta').map(key => ({key, component: props.catalog.find(component => component.key === configurationComponentKey(key) || component.aliases.includes(configurationComponentKey(key)))})));
const componentInstances = computed(() => instances.value.filter(instance => instance.component?.key === selectedKey.value));
const validInstanceId = computed(() => /^\d+$/.test(instanceId.value) && Number.isSafeInteger(Number(instanceId.value)) && Number(instanceId.value) <= 2147483647);
const canEditInstance = computed(() => !selectedComponent.value?.indexed || !newInstance.value || validInstanceId.value);
const activeInstance = computed<Instance | undefined>(() => {
    const component = selectedComponent.value;
    if (!component) return instances.value.find(instance => instance.key === selectedKey.value);
    if (!newInstance.value) return componentInstances.value.find(instance => instance.key === storedInstanceKey.value) ?? {key: storedInstanceKey.value || component.key, component};
    const existing = validInstanceId.value ? componentInstances.value.find(instance => instanceNumber(instance) === Number(instanceId.value)) : undefined;
    return existing ?? {key: `${component.key}:${validInstanceId.value ? Number(instanceId.value) : ''}`, component};
});
const hasStoredInstance = computed(() => !!activeInstance.value && Object.hasOwn(props.modelValue, activeInstance.value.key));
const componentGroups = computed(() => {
    const available = props.catalog.filter(component => (component.configurable !== false || instances.value.some(instance => instance.component?.key === component.key)) && (!props.readonly || instances.value.some(instance => instance.component?.key === component.key)));
    const groups = [...new Set(available.map(component => component.category))].map(category => ({label: category, items: available.filter(component => component.category === category).map(component => ({label: component.label, value: component.key}))}));
    const unknown = instances.value.filter(instance => !instance.component);
    if (unknown.length) groups.push({label: 'Native settings', items: unknown.map(instance => ({label: instance.key, value: instance.key}))});
    return groups;
});

watch(componentGroups, groups => {
    if (groups.some(group => group.items.some(item => item.value === selectedKey.value))) return;
    const first = instances.value[0];
    selectComponent(first?.component?.key ?? first?.key ?? '');
}, {immediate: true});
watch(() => props.modelValue, value => {
    if (!localErrors.json) jsonDraft.value = JSON.stringify(value, null, 2);
}, {immediate: true, deep: true});
watch(() => Object.keys(localErrors).length, count => emit('valid', count === 0), {immediate: true});
watch(() => props.mode, mode => {editorMode.value = mode;});
watch(editorMode, mode => {
    if (mode === 'json' && !localErrors.json) jsonDraft.value = JSON.stringify(props.modelValue, null, 2);
});

function fullPath(key: string, path: string): string {return `${key}.${path}`;}
function fieldId(key: string, path: string, suffix: string): string {return `${uniqueId}-${key}-${path}-${suffix}`;}
function valueOf(key: string, path: string): unknown {return configurationValue(props.modelValue, fullPath(key, path));}
function included(key: string, path: string): boolean {return valueOf(key, path) !== undefined;}
function fieldType(field: CatalogField): string {
    const schema = field.schema;
    const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter(type => type !== 'null');
    if (types.length > 1) return 'mixed';
    return types.find(type => type) ?? schema.anyOf?.map(branch => branch.type).find(type => typeof type === 'string' && type !== 'null')?.toString() ?? 'object';
}
function nullable(field: CatalogField): boolean {return (Array.isArray(field.schema.type) && field.schema.type.includes('null')) || !!field.schema.anyOf?.some(branch => branch.type === 'null') || !!field.schema.enum?.includes(null);}
function enumValues(field: CatalogField): Array<string | number | boolean> {return (field.schema.enum ?? []).filter((value): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value));}
function scalarValue(key: string, field: CatalogField): string | number | boolean | undefined {
    const value = valueOf(key, field.path);
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
}
function inputValue(key: string, field: CatalogField): string | number {
    const value = valueOf(key, field.path);
    return typeof value === 'string' || typeof value === 'number' ? value : '';
}
function initialValue(field: CatalogField): unknown {
    const values = enumValues(field);
    if (values.length) return values[0];
    if (field.schema.default !== undefined) return field.schema.default;
    const type = fieldType(field);
    if (type === 'boolean') return false;
    if (type === 'string') return '';
    if (type === 'number' || type === 'integer') return field.schema.minimum ?? 0;
    if (type === 'array') return [];
    return {};
}
function inputType(field: CatalogField): 'text' | 'password' | 'number' {
    if (fieldType(field) === 'number' || fieldType(field) === 'integer') return 'number';
    return field.schema.writeOnly === true || field.schema.secret === true || field.schema.format === 'password' ? 'password' : 'text';
}
function fieldHint(field: CatalogField): string {
    const hints = [field.description];
    if (field.schema.unit) hints.push(`Unit: ${field.schema.unit}`);
    if (field.schema.minimum !== undefined) hints.push(`Minimum: ${field.schema.minimum}`);
    if (field.schema.maximum !== undefined) hints.push(`Maximum: ${field.schema.maximum}`);
    return hints.filter(Boolean).join('. ');
}
function displayValue(key: string, field: CatalogField): string {
    if (inputType(field) === 'password') return 'Included (hidden)';
    const value = valueOf(key, field.path);
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
function fieldError(key: string, path: string): string {return localErrors[fullPath(key, path)] ?? props.issues.find(issue => issue.field === fullPath(key, path))?.error ?? '';}
function fields(component: ConfigurationCatalogComponent): CatalogField[] {
    return component.fields.filter(field => field.schema.readOnly !== true && !component.fields.some(child => child.path.startsWith(`${field.path}.`)));
}
function sections(instance: Instance): string[] {return instance.component ? [...new Set(fields(instance.component).filter(field => !props.readonly || included(instance.key, field.path)).map(field => field.section))] : [];}
function sectionFields(instance: Instance, section: string): CatalogField[] {return instance.component ? fields(instance.component).filter(field => field.section === section && (!props.readonly || included(instance.key, field.path))) : [];}
function lockedBy(instance: Instance, field: CatalogField): string {
    for (const source of instance.component?.fields ?? []) {
        const locks: unknown = source.schema.locks;
        if (!Array.isArray(locks)) continue;
        for (const lock of locks) {
            if (!lock || typeof lock !== 'object') continue;
            const rule = lock as Record<string, unknown>;
            if (rule.value === valueOf(instance.key, source.path) && Array.isArray(rule.fields) && rule.fields.includes(field.path)) return `Controlled by ${source.label}. Leave this setting unchanged or choose another preset.`;
        }
    }
    return '';
}
function preservedSettings(instance: Instance): string {
    let value: Record<string, unknown> = {[instance.key]: props.modelValue[instance.key]};
    for (const field of instance.component?.fields ?? []) {
        if (inputType(field) === 'password' && included(instance.key, field.path)) value = editConfigurationValue(value, {path:fullPath(instance.key, field.path), value:'Included (hidden)'});
    }
    return JSON.stringify(value[instance.key], null, 2);
}
function instanceTitle(instance: Instance): string {return instance.component?.label ?? instance.key;}
function write(path: string, value: unknown) {
    if (props.disabled || props.readonly) return;
    delete localErrors[path];
    delete complexDrafts[path];
    const target = activeInstance.value?.key;
    emit('update:modelValue', editConfigurationValue(props.modelValue, {path, value}));
    if (newInstance.value && target && path.startsWith(`${target}.`)) selectInstance(target);
}
function includeField(key: string, field: CatalogField, include: boolean) {
    if (props.disabled || props.readonly || !canEditInstance.value) return;
    const path = fullPath(key, field.path);
    delete localErrors[path];
    delete complexDrafts[path];
    if (include) write(path, initialValue(field));
    else emit('update:modelValue', editConfigurationValue(props.modelValue, {path, remove: true}));
}
function writeScalar(key: string, field: CatalogField, value: string | number | undefined) {
    const path = fullPath(key, field.path);
    if (fieldType(field) === 'number' || fieldType(field) === 'integer') {
        if (value === '' || value === undefined || !Number.isFinite(Number(value))) {localErrors[path] = 'Enter a number or leave this setting unchanged.'; return;}
        write(path, Number(value));
    } else write(path, value ?? '');
}
function complexDraft(key: string, path: string): string {return complexDrafts[fullPath(key, path)] ?? JSON.stringify(valueOf(key, path), null, 2);}
function writeComplex(key: string, path: string, event: Event) {
    if (props.disabled || props.readonly) return;
    const full = fullPath(key, path);
    const text = (event.target as HTMLTextAreaElement).value;
    complexDrafts[full] = text;
    try {const value: unknown = JSON.parse(text); write(full, value);} catch {localErrors[full] = 'Enter valid JSON or leave this setting unchanged.';}
}
function editJson(event: Event) {
    if (props.disabled || props.readonly) return;
    jsonDraft.value = (event.target as HTMLTextAreaElement).value;
    try {
        const value: unknown = JSON.parse(jsonDraft.value);
        if (!value || typeof value !== 'object' || Array.isArray(value)) {localErrors.json = 'Configuration must be a JSON object.'; return;}
        for (const key of Object.keys(localErrors)) delete localErrors[key];
        emit('update:modelValue', value as Record<string, unknown>);
    } catch {localErrors.json = 'Enter valid JSON before saving.';}
}
function instanceNumber(instance: Instance): number | undefined {
    const suffix = instance.key.split(':')[1];
    const value = suffix ?? configurationValue(props.modelValue[instance.key], 'id');
    return value !== undefined && /^\d+$/.test(String(value)) ? Number(value) : undefined;
}
function instanceLabel(instance: Instance): string {
    const id = instanceNumber(instance);
    return id === undefined ? instance.key : `ID ${id}`;
}
function selectComponent(key: string) {
    selectedKey.value = key;
    helpField.value = '';
    const first = componentInstances.value[0];
    if (first) selectInstance(first.key);
    else startInstance();
}
function selectInstance(key: string) {
    storedInstanceKey.value = key;
    newInstance.value = false;
    instanceId.value = '';
}
function startInstance() {
    storedInstanceKey.value = '';
    newInstance.value = selectedComponent.value?.indexed === true;
    instanceId.value = '';
}
function removeComponent(key: string) {
    if (props.disabled || props.readonly) return;
    const copy = {...props.modelValue};
    delete copy[key];
    for (const path of Object.keys(localErrors)) if (path.startsWith(`${key}.`)) delete localErrors[path];
    emit('update:modelValue', copy);
    const remaining = componentInstances.value.find(instance => instance.key !== key);
    if (remaining) selectInstance(remaining.key);
    else startInstance();
}
</script>

<style scoped>
.configuration-editor { color: var(--color-text-primary); font-size: var(--type-body); }
.configuration-hint { color: var(--color-text-secondary); max-width: var(--prose-max-width); }
.configuration-heading { font-size: var(--type-body); font-weight: var(--font-semibold); }
.configuration-error { color: var(--color-input-error); }
.configuration-json { overflow-wrap: anywhere; white-space: pre-wrap; font-size: var(--type-body); padding: var(--space-3); }
.configuration-section-heading { color: var(--color-text-secondary); font-size: var(--type-body); font-weight: var(--font-semibold); margin-bottom: var(--space-2); }
.configuration-field { padding: var(--space-1) 0; }
.configuration-field-label, .configuration-value, .configuration-unchanged { padding: var(--space-2) 0; overflow-wrap: anywhere; }
.configuration-unchanged { color: var(--color-text-secondary); }
.configuration-instance-id { max-width: 20rem; }
.configuration-instance { min-height: var(--touch-target-min); padding: var(--space-2) var(--space-3); color: var(--color-text-secondary); background: var(--color-surface-2); border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); }
.configuration-instance:hover { background: var(--color-surface-3); color: var(--color-text-primary); }
.configuration-instance[aria-pressed="true"] { background: var(--color-primary-subtle); color: var(--color-primary-text); border-color: var(--color-primary); }
.configuration-instance:active { background: var(--color-surface-4); }
.configuration-instance:focus-visible, .configuration-help-button:focus-visible { outline: var(--focus-ring-width) solid var(--color-border-focus); outline-offset: var(--focus-ring-offset); }
.configuration-help-button { min-width: var(--touch-target-min); min-height: var(--touch-target-min); color: var(--color-text-secondary); border-radius: var(--radius-md); }
.configuration-help-button:hover, .configuration-help-button[aria-expanded="true"] { color: var(--color-primary-text); background: var(--color-surface-3); }
.configuration-help-button:active { background: var(--color-surface-4); }
.configuration-help { color: var(--color-text-secondary); }
@media (max-width: 767px) {
    .configuration-unchanged { display: none; }
}
summary { cursor: pointer; min-height: var(--touch-target-min); padding: var(--space-2) 0; }
summary:focus-visible { outline: var(--focus-ring-width) solid var(--color-border-focus); }
</style>
