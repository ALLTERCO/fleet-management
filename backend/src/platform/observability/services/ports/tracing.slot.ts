// The slot behind tracing; the Nest provider is the same instance.

import {ObservabilityTracingFactory} from '../observabilityTracingFactory.service';

import type {ObservabilityTracing} from '../observabilityTracing.service';

const slot: {instance?: ObservabilityTracing} = {};

/** The tracing provider; created on first use so callers before boot and tests still work. */
export function observabilityTracing(): ObservabilityTracing {
    slot.instance ??= ObservabilityTracingFactory.create();
    return slot.instance;
}
