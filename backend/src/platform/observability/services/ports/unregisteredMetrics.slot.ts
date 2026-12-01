// The slot behind the rejected-metric log; the Nest provider is the same instance.

import {ObservabilityUnregisteredMetricsFactory} from '../observabilityUnregisteredMetricsFactory.service';

import type {ObservabilityUnregisteredMetrics} from '../observabilityUnregisteredMetrics.service';

const slot: {instance?: ObservabilityUnregisteredMetrics} = {};

/** The rejected-metric log; created on first use so callers before boot and tests still work. */
export function observabilityUnregisteredMetrics(): ObservabilityUnregisteredMetrics {
    slot.instance ??= ObservabilityUnregisteredMetricsFactory.create();
    return slot.instance;
}
