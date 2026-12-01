// COUNTER_DEFS is the single source for the mirror loop here and the
// Prometheus formatter's named-counter section.

import {getLevel} from '../level';
import {
    COUNTER_DEFS,
    type CounterName,
    type GaugeName,
    type LabeledCounterName,
    type LabeledGaugeName,
    type MetricDefinition
} from '../metricNames';
import {
    flagUnregisteredMetric,
    INTERNAL_COUNTER_NAMES,
    INTERNAL_GAUGE_NAMES
} from './internalMetricRegistry';
import {observabilityMetricStore} from './ports/metricStore.slot';
import {liveGauge, mirrorCounter} from './processMetrics';

export type {
    CounterName,
    GaugeName,
    LabeledCounterName,
    LabeledGaugeName,
    MetricDefinition
};
export {COUNTER_DEFS};

const METRIC_DEFINITIONS: Readonly<Record<string, MetricDefinition>> =
    COUNTER_DEFS;

function prometheusScale(definition: MetricDefinition): number {
    return definition.prometheusScale ?? 1;
}

for (const [name, def] of Object.entries(COUNTER_DEFS)) {
    const read = () =>
        (def.type === 'gauge'
            ? (observabilityMetricStore().gauges.get(name) ?? 0)
            : (observabilityMetricStore().counters.get(name) ?? 0)) *
        prometheusScale(def);
    if (def.type === 'gauge') liveGauge(def.prometheusName, def.help, read);
    else mirrorCounter(def.prometheusName, def.help, read);
}

function sortLabels(labels: Record<string, string>): Record<string, string> {
    return Object.fromEntries(
        Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))
    );
}

function labelKey(name: string, labels: Record<string, string>): string {
    return JSON.stringify({name, labels});
}

const SYSTEM_HEALTH_COUNTERS = new Set<CounterName>([
    'em_stats_data_dropped',
    'em_stats_overflow_spilled',
    'audit_overflow_saturated',
    'authz_rebuild_slow_total',
    'em_counter_reading_data_dropped',
    'em_counter_reading_clock_skew_skipped'
]);

export function incrementCounter(name: CounterName, delta = 1): void {
    if (getLevel() < 2 && !SYSTEM_HEALTH_COUNTERS.has(name)) return;
    if (!(name in METRIC_DEFINITIONS) && !INTERNAL_COUNTER_NAMES.has(name)) {
        flagUnregisteredMetric('counter', name);
        return;
    }
    observabilityMetricStore().counters.set(
        name,
        (observabilityMetricStore().counters.get(name) ?? 0) + delta
    );
}

export function incrementApplicationEvent(name: string, delta = 1): void {
    if (getLevel() < 2) return;
    if (!Number.isFinite(delta) || delta < 0) return;
    const next =
        (observabilityMetricStore().applicationEvents.get(name) ?? 0) + delta;
    if (Number.isFinite(next))
        observabilityMetricStore().applicationEvents.set(name, next);
}

export function getCounter(name: CounterName): number {
    return observabilityMetricStore().counters.get(name) ?? 0;
}

export function incrementLabeledCounter(
    name: LabeledCounterName,
    labels: Record<string, string>,
    delta = 1
): void {
    if (getLevel() < 2) return;
    const sortedLabels = sortLabels(labels);
    const key = labelKey(name, sortedLabels);
    const current = observabilityMetricStore().labeledCounters.get(key);
    observabilityMetricStore().labeledCounters.set(key, {
        name,
        labels: sortedLabels,
        value: (current?.value ?? 0) + delta
    });
}

export function getLabeledCounter(
    name: LabeledCounterName,
    labels: Record<string, string>
): number {
    const key = labelKey(name, sortLabels(labels));
    return observabilityMetricStore().labeledCounters.get(key)?.value ?? 0;
}

export function getLabeledGauge(
    name: LabeledGaugeName,
    labels: Record<string, string>
): number {
    const key = labelKey(name, sortLabels(labels));
    return observabilityMetricStore().labeledGauges.get(key)?.value ?? 0;
}

export function getGauge(name: GaugeName): number {
    return observabilityMetricStore().gauges.get(name) ?? 0;
}

export function setGauge(name: GaugeName, value: number): void {
    if (getLevel() < 1) return;
    if (
        METRIC_DEFINITIONS[name]?.type !== 'gauge' &&
        !INTERNAL_GAUGE_NAMES.has(name)
    ) {
        flagUnregisteredMetric('gauge', name);
        return;
    }
    observabilityMetricStore().gauges.set(name, value);
}

export function setLabeledGauge(
    name: LabeledGaugeName,
    labels: Record<string, string>,
    value: number
): void {
    if (getLevel() < 1) return;
    const sortedLabels = sortLabels(labels);
    observabilityMetricStore().labeledGauges.set(labelKey(name, sortedLabels), {
        name,
        labels: sortedLabels,
        value
    });
}

export function removeGauge(name: GaugeName): void {
    observabilityMetricStore().gauges.delete(name);
}

export function replaceLabeledGauges(
    name: LabeledGaugeName,
    samples: ReadonlyArray<{labels: Record<string, string>; value: number}>
): void {
    if (getLevel() < 1) return;
    const entries = samples.map(({labels, value}) => {
        const sortedLabels = sortLabels(labels);
        return {name, labels: sortedLabels, value};
    });
    observabilityMetricStore().labeledGauges.clearName(name);
    for (const entry of entries) {
        observabilityMetricStore().labeledGauges.set(
            labelKey(name, entry.labels),
            entry
        );
    }
}
