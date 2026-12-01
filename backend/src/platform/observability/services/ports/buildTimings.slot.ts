// The slot behind buildTimings; the Nest provider is the same instance.

import {ObservabilityBuildTimingsFactory} from '../observabilityBuildTimingsFactory.service';

import type {ObservabilityBuildTimings} from '../observabilityBuildTimings.service';

const slot: {instance?: ObservabilityBuildTimings} = {};

/** The buildTimings provider; created on first use so callers before boot and tests still work. */
export function observabilityBuildTimings(): ObservabilityBuildTimings {
    slot.instance ??= ObservabilityBuildTimingsFactory.create();
    return slot.instance;
}
