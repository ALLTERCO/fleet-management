// The slot behind timings; the Nest provider is the same instance.

import {ObservabilityTimingsFactory} from '../observabilityTimingsFactory.service';

import type {ObservabilityTimings} from '../observabilityTimings.service';

const slot: {instance?: ObservabilityTimings} = {};

/** The timings provider; created on first use so callers before boot and tests still work. */
export function observabilityTimings(): ObservabilityTimings {
    slot.instance ??= ObservabilityTimingsFactory.create();
    return slot.instance;
}
