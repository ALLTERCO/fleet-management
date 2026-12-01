// The slot behind emSyncPushMetrics; the Nest provider is the same instance.

import {ObservabilityEmSyncPushMetricsFactory} from '../observabilityEmSyncPushMetricsFactory.service';

import type {ObservabilityEmSyncPushMetrics} from '../observabilityEmSyncPushMetrics.service';

const slot: {instance?: ObservabilityEmSyncPushMetrics} = {};

/** The emSyncPushMetrics provider; created on first use so callers before boot and tests still work. */
export function observabilityEmSyncPushMetrics(): ObservabilityEmSyncPushMetrics {
    slot.instance ??= ObservabilityEmSyncPushMetricsFactory.create();
    return slot.instance;
}
