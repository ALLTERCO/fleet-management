// The slot behind topology; the Nest provider is the same instance.

import {ObservabilityTopologyFactory} from '../observabilityTopologyFactory.service';

import type {ObservabilityTopology} from '../observabilityTopology.service';

const slot: {instance?: ObservabilityTopology} = {};

/** The topology provider; created on first use so callers before boot and tests still work. */
export function observabilityTopology(): ObservabilityTopology {
    slot.instance ??= ObservabilityTopologyFactory.create();
    return slot.instance;
}
