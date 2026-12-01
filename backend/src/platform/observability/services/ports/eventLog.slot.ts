// The slot behind eventLog; the Nest provider is the same instance.

import {ObservabilityEventLogFactory} from '../observabilityEventLogFactory.service';

import type {ObservabilityEventLog} from '../observabilityEventLog.service';

const slot: {instance?: ObservabilityEventLog} = {};

/** The eventLog provider; created on first use so callers before boot and tests still work. */
export function observabilityEventLog(): ObservabilityEventLog {
    slot.instance ??= ObservabilityEventLogFactory.create();
    return slot.instance;
}
