// The slot behind the metric store; the Nest provider is the same instance.

import {ObservabilityMetricStoreFactory} from '../observabilityMetricStoreFactory.service';

import type {ObservabilityMetricStore} from '../observabilityMetricStore.service';

const slot: {store?: ObservabilityMetricStore} = {};

/** The metric store; created on first use so readers before boot and tests still work. */
export function observabilityMetricStore(): ObservabilityMetricStore {
    slot.store ??= ObservabilityMetricStoreFactory.create();
    return slot.store;
}
