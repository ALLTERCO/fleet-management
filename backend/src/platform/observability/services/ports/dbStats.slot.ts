// The slot behind the database telemetry runner; the Nest provider is the same instance.

import {ObservabilityDbStatsFactory} from '../observabilityDbStatsFactory.service';

import type {ObservabilityDbStats} from '../observabilityDbStats.service';

const slot: {instance?: ObservabilityDbStats} = {};

/** The database telemetry runner; created on first use so callers before boot and tests still work. */
export function observabilityDbStats(): ObservabilityDbStats {
    slot.instance ??= ObservabilityDbStatsFactory.create();
    return slot.instance;
}
