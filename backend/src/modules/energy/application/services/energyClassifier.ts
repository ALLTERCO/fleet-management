// One function maps (component, field, value) to storage (tag, domain) via a tier cascade

import {
    AC_ACTIVE_POWER_COMPONENTS,
    AC_MIN_VOLTAGE_DEFAULT,
    CONSUMED_ENERGY_PATH,
    RETURNED_ENERGY_PATH,
    SINGLE_ACTIVE_POWER_FIELDS,
    SINGLE_CURRENT_FIELD,
    SINGLE_VOLTAGE_FIELD,
    TOTAL_ACTIVE_POWER_FIELD
} from '@contracts/componentPower';

import {lookupBTHomeEnergy} from '../../../devices/application/services/bthomeSpec';
import {classifyVcConfig} from '../../../devices/application/services/vcHeuristic';
import {NON_COMPONENT_KEYS} from '../../../devices/application/utils/deviceStatusKeys';

import type {DomainSignals} from '../../public/types/energy.capture.types';
import type {
    ClassificationResult,
    ClassifyInput
} from '../types/energyClassifier.types';
import type {EnergyDomain, EnergyTag} from '../types/energyTypes';

// Tag names match rows already in device_em.stats; renaming needs a backfill migration
export {
    commodityForTag,
    type EnergyCommodity
} from '@contracts/energy';

export type {DomainSignals} from '../../public/types/energy.capture.types';
export type {EnergyDomain, EnergyTag};

// Source of truth for cumulative-counter tags; a new delta tag must be added here too
export const DELTA_TAGS: ReadonlySet<EnergyTag> = new Set([
    'total_act_energy',
    'total_act_ret_energy',
    'volume_l',
    'volume_m3',
    // Explicit operator/device mapping only; never inferred from sign or unit.
    'volume_returned_m3',
    'thermal_energy_kwh',
    // bm charge/discharge are cumulative Amp-hour counters.
    'charge_ah',
    'discharge_ah'
]);

// Delta-ness belongs to the tag, derived from DELTA_TAGS, not stored per field
interface FieldEntry {
    tag: EnergyTag;
}

interface ComponentEntry {
    domain: EnergyDomain;
    fields: Record<string, FieldEntry>;
    // Matcher for dynamic sub-keys static fields cannot list (bm cells); runs on lookup miss
    dynamicField?: (baseField: string) => DynamicFieldMatch | null;
}

interface DynamicFieldMatch {
    tag: EnergyTag;
    channel: number;
}

// Shared field map for AC-mains PM/EM; PM1 emits aprtpower, EM/EM1 emit aprt_power
const [APOWER_FIELD, ACT_POWER_FIELD] = SINGLE_ACTIVE_POWER_FIELDS;
const AC_MAINS_FIELDS: Record<string, FieldEntry> = {
    [SINGLE_CURRENT_FIELD]: {tag: 'current'},
    [SINGLE_VOLTAGE_FIELD]: {tag: 'voltage'},
    [APOWER_FIELD]: {tag: 'power'},
    [ACT_POWER_FIELD]: {tag: 'power'},
    aprt_power: {tag: 'apparent_power'},
    aprtpower: {tag: 'apparent_power'},
    pf: {tag: 'power_factor'},
    freq: {tag: 'frequency'},
    [TOTAL_ACTIVE_POWER_FIELD]: {tag: 'total_power'},
    total_aprt_power: {tag: 'total_apparent_power'},
    total_current: {tag: 'total_current'},
    n_current: {tag: 'neutral_current'},
    [CONSUMED_ENERGY_PATH]: {tag: 'total_act_energy'},
    [RETURNED_ENERGY_PATH]: {tag: 'total_act_ret_energy'}
};

// Voltmeter domain is unspecified (AC line or DC analog) so ac_mains dashboards skip it
const VOLTMETER_FIELDS: Record<string, FieldEntry> = {
    voltage: {tag: 'voltage'}
};

// Battery monitor is DC; Ah counters stay in native Ah, never folded into Wh totals
const BM_FIELDS: Record<string, FieldEntry> = {
    power: {tag: 'power'},
    voltage: {tag: 'voltage'},
    current: {tag: 'current'},
    soc: {tag: 'soc'},
    soh: {tag: 'soh'},
    cycles: {tag: 'cycles'},
    'energy_ch.total': {tag: 'charge_ah'},
    'energy_disch.total': {tag: 'discharge_ah'}
};

// Cell keys B1..BN are dynamic, so match a pattern and carry the cell index in channel
const BM_CELL_PATTERN = /^batteries\.B(\d+)\.(voltage|tC)$/;
const BM_CELL_TAGS: Readonly<Record<string, EnergyTag>> = {
    voltage: 'voltage',
    tC: 'temperature_c'
};

function matchBmCell(baseField: string): DynamicFieldMatch | null {
    const m = BM_CELL_PATTERN.exec(baseField);
    if (!m) return null;
    return {tag: BM_CELL_TAGS[m[2]], channel: Number.parseInt(m[1], 10)};
}

const COMPONENT_REGISTRY: Record<string, ComponentEntry> = {
    // Derived from AC_ACTIVE_POWER_COMPONENTS so a new metered type is added in one place
    ...Object.fromEntries(
        AC_ACTIVE_POWER_COMPONENTS.map((prefix): [string, ComponentEntry] => [
            prefix,
            {domain: 'ac_mains', fields: AC_MAINS_FIELDS}
        ])
    ),
    voltmeter: {domain: 'unspecified', fields: VOLTMETER_FIELDS},
    bm: {
        domain: 'dc_battery',
        fields: BM_FIELDS,
        dynamicField: matchBmCell
    }
};

// Domain comes from the reading, not fixed; em/em1 are AC, voltmeter operator-set, bm DC
const DOMAIN_DETECTION_COMPONENTS: ReadonlySet<string> = new Set(
    AC_ACTIVE_POWER_COMPONENTS.filter((c) => c !== 'em' && c !== 'em1')
);

// em/em1 keep their own 1-minute records via em-sync, so live readings are display only
const DEVICE_RECORDED_COMPONENTS: ReadonlySet<string> = new Set(['em', 'em1']);

// The meter's record has no frequency, so that one live reading stays history.
const LIVE_TAGS_OF_RECORDED_COMPONENTS: ReadonlySet<string> = new Set([
    'frequency'
]);

export function hasDeviceRecordedHistory(componentKey: string): boolean {
    const type = extractComponentType(componentKey);
    return type !== null && DEVICE_RECORDED_COMPONENTS.has(type);
}

export function keepsLiveHistory(input: {
    componentKey: string;
    tag: string;
}): boolean {
    return (
        !hasDeviceRecordedHistory(input.componentKey) ||
        LIVE_TAGS_OF_RECORDED_COMPONENTS.has(input.tag)
    );
}

// AC vs DC from the reading: no frequency and low voltage means DC, else AC default
export function detectElectricalDomain(input: {
    signals: DomainSignals;
    defaultDomain: EnergyDomain;
    acMinVoltage: number;
}): EnergyDomain {
    const {freq, voltage} = input.signals;
    if (typeof freq === 'number' && freq > 0) return 'ac_mains';
    if (typeof voltage === 'number' && voltage < input.acMinVoltage) {
        return 'dc_bus';
    }
    return input.defaultDomain;
}

// True when a component's domain is read-derived (so capture resolves signals).
export function componentUsesDomainDetection(componentKey: string): boolean {
    const type = extractComponentType(componentKey);
    return type !== null && DOMAIN_DETECTION_COMPONENTS.has(type);
}

// A dc_* domain with real AC frequency is impossible, so flag it as likely misclassified
export function domainContradictsSignals(
    domain: string,
    signals: DomainSignals
): boolean {
    return (
        domain.startsWith('dc_') &&
        typeof signals.freq === 'number' &&
        signals.freq > 0
    );
}

// Operator override: highest priority, adapted into ClassificationResult like every tier
export function classifyFromOverride(
    override: {tag: string; domain: string; channel: number},
    fieldName: string
): ClassificationResult {
    const {phase, baseField: _} = extractPhasePrefix(fieldName);
    return {
        tag: override.tag as ClassificationResult['tag'],
        domain: override.domain as ClassificationResult['domain'],
        classifierSource: 'table',
        // Overrides store the final tag; delta-ness is looked up in DELTA_TAGS
        isDelta: DELTA_TAGS.has(override.tag as ClassificationResult['tag']),
        phase,
        channel: override.channel,
        scale: 1
    };
}

export function classify(input: ClassifyInput): ClassificationResult | null {
    const componentType = extractComponentType(input.componentKey);
    if (!componentType) return null;
    if (NON_COMPONENT_KEYS.has(componentType)) return null;

    const entry = COMPONENT_REGISTRY[componentType];
    if (!entry) return null;

    const {phase, baseField} = extractPhasePrefix(input.fieldName);
    const fieldEntry = entry.fields[baseField];
    if (fieldEntry) {
        return {
            tag: fieldEntry.tag,
            domain: resolveDomain(componentType, entry.domain, input),
            classifierSource: 'native_registry',
            isDelta: DELTA_TAGS.has(fieldEntry.tag),
            phase,
            scale: 1
        };
    }

    // Dynamic sub-keys carry the index in the row channel; the static map cannot list them
    const dynamic = entry.dynamicField?.(baseField);
    if (dynamic) {
        return {
            tag: dynamic.tag,
            domain: resolveDomain(componentType, entry.domain, input),
            classifierSource: 'native_registry',
            isDelta: DELTA_TAGS.has(dynamic.tag),
            phase,
            channel: dynamic.channel,
            scale: 1
        };
    }

    return null;
}

// Registry domain for fixed components; read-derived (AC/DC) for the rest.
function resolveDomain(
    componentType: string,
    defaultDomain: EnergyDomain,
    input: ClassifyInput
): EnergyDomain {
    if (!DOMAIN_DETECTION_COMPONENTS.has(componentType) || !input.signals) {
        return defaultDomain;
    }
    return detectElectricalDomain({
        signals: input.signals,
        defaultDomain,
        acMinVoltage: input.acMinVoltage ?? AC_MIN_VOLTAGE_DEFAULT
    });
}

// BTHome spec table; config is the bthomesensor:N entry carrying the BTHome obj_id
export function classifyBTHomeComponent(
    config: {obj_id?: unknown; idx?: unknown} | null | undefined
): ClassificationResult | null {
    if (!config || typeof config.obj_id !== 'number') return null;
    const spec = lookupBTHomeEnergy(config.obj_id);
    if (!spec) return null;
    // A second instance of an energy object is the returned reading (BLU MCB sends 0x4D twice)
    const idx = typeof config.idx === 'number' ? config.idx : 0;
    const tag = spec.retTag && idx >= 1 ? spec.retTag : spec.tag;
    return {
        tag,
        domain: spec.domain,
        classifierSource: 'bthome',
        isDelta: spec.isDelta,
        phase: 'z',
        scale: spec.scale
    };
}

// Virtual-component heuristic reading .name and .meta.ui.unit hints from the config
export function classifyVirtualComponent(
    config: {name?: unknown; meta?: {ui?: {unit?: unknown}}} | null | undefined
): ClassificationResult | null {
    if (!config) return null;
    const name = typeof config.name === 'string' ? config.name : undefined;
    const unit =
        typeof config.meta?.ui?.unit === 'string'
            ? config.meta.ui.unit
            : undefined;
    const result = classifyVcConfig({name, unit});
    if (!result) return null;
    return {
        tag: result.tag,
        domain: result.domain,
        classifierSource: 'heuristic',
        isDelta: result.isDelta,
        phase: 'z',
        scale: result.scale
    };
}

function extractComponentType(componentKey: string): string | null {
    const colon = componentKey.indexOf(':');
    if (colon <= 0) return null;
    return componentKey.slice(0, colon);
}

// Component-type to config-dependent classifier map shared by capture and enumerator
const CONFIG_DEPENDENT_CLASSIFIERS: Readonly<
    Record<string, (cfg: unknown) => ClassificationResult | null>
> = {
    bthomesensor: (cfg) => classifyBTHomeComponent(cfg as {obj_id?: unknown}),
    number: (cfg) =>
        classifyVirtualComponent(
            cfg as {name?: unknown; meta?: {ui?: {unit?: unknown}}}
        ),
    boolean: (cfg) =>
        classifyVirtualComponent(
            cfg as {name?: unknown; meta?: {ui?: {unit?: unknown}}}
        ),
    enum: (cfg) =>
        classifyVirtualComponent(
            cfg as {name?: unknown; meta?: {ui?: {unit?: unknown}}}
        ),
    text: (cfg) =>
        classifyVirtualComponent(
            cfg as {name?: unknown; meta?: {ui?: {unit?: unknown}}}
        )
};

// Config-dependent classifier for a component, or null; tiers 3/4 only classify `value`
export function pickConfigClassifier(
    componentKey: string,
    fieldName: string
): ((cfg: unknown) => ClassificationResult | null) | null {
    if (fieldName !== 'value') return null;
    const componentType = extractComponentType(componentKey);
    if (!componentType) return null;
    return CONFIG_DEPENDENT_CLASSIFIERS[componentType] ?? null;
}

// Native tier then config tier for value fields; overrides deliberately not applied here
export function classifyObservedField(input: {
    componentKey: string;
    fieldName: string;
    config?: unknown;
}): ClassificationResult | null {
    const native = classify({
        componentKey: input.componentKey,
        fieldName: input.fieldName
    });
    if (native) return native;
    const classifierFn = pickConfigClassifier(
        input.componentKey,
        input.fieldName
    );
    if (!classifierFn || input.config == null) return null;
    return classifierFn(input.config);
}

function extractPhasePrefix(fieldName: string): {
    phase: 'a' | 'b' | 'c' | 'z';
    baseField: string;
} {
    // Per-phase fields look like a_voltage / b_act_power / c_pf.
    if (fieldName.length >= 2 && fieldName[1] === '_') {
        const prefix = fieldName[0];
        if (prefix === 'a' || prefix === 'b' || prefix === 'c') {
            return {phase: prefix, baseField: fieldName.slice(2)};
        }
    }
    return {phase: 'z', baseField: fieldName};
}
