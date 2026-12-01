// The slot behind the observability level holder; the Nest provider is the same instance.

import {ObservabilityLevelFactory} from '../observabilityLevelFactory.service';

import type {ObservabilityLevel} from '../observabilityLevel.service';

const slot: {level?: ObservabilityLevel} = {};

/** The level holder; created on first use so readers before boot and tests still work. */
export function observabilityLevel(): ObservabilityLevel {
    slot.level ??= ObservabilityLevelFactory.create();
    return slot.level;
}
