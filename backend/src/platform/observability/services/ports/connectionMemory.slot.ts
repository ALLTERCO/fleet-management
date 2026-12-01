// The slot behind connectionMemory; the Nest provider is the same instance.

import {ObservabilityConnectionMemoryFactory} from '../observabilityConnectionMemoryFactory.service';

import type {ObservabilityConnectionMemory} from '../observabilityConnectionMemory.service';

const slot: {instance?: ObservabilityConnectionMemory} = {};

/** The connectionMemory provider; created on first use so callers before boot and tests still work. */
export function observabilityConnectionMemory(): ObservabilityConnectionMemory {
    slot.instance ??= ObservabilityConnectionMemoryFactory.create();
    return slot.instance;
}
