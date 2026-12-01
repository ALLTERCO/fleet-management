// The slot behind the pool metrics keeper; the Nest provider is the same instance.

import {ObservabilityDbPoolMetricsFactory} from '../observabilityDbPoolMetricsFactory.service';

import type {ObservabilityDbPoolMetrics} from '../observabilityDbPoolMetrics.service';

const slot: {instance?: ObservabilityDbPoolMetrics} = {};

/** The pool metrics keeper; created on first use so callers before boot and tests still work. */
export function observabilityDbPoolMetrics(): ObservabilityDbPoolMetrics {
    slot.instance ??= ObservabilityDbPoolMetricsFactory.create();
    return slot.instance;
}
