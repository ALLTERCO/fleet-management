// How much observability collects, 0 to 3, and the current value. A leaf
// module, so config and the counters read it without importing the samplers.
import {observabilityLevel} from './services/ports/level.slot';

import type {ObsLevel} from './types/observabilityObsLevel.types';

export type {ObsLevel};

export function getLevel(): ObsLevel {
    return observabilityLevel().get();
}

// Only the samplers set it, since they start and stop their timers with it.
export function storeLevel(level: ObsLevel): void {
    observabilityLevel().store(level);
}
