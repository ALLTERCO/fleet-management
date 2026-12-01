import {observabilityBuildTimings} from './ports/buildTimings.slot';

import type {ObservabilityBuildTimings} from './observabilityBuildTimings.service';

export type {
    BuildTiming,
    SlowBuildEntry,
    SlowBuildStats
} from './observabilityBuildTimings.service';

type Api = ObservabilityBuildTimings;

export function recordBuildTiming(
    ...args: Parameters<Api['recordBuildTiming']>
): void {
    observabilityBuildTimings().recordBuildTiming(...args);
}

export function getSlowBuilds(
    ...args: Parameters<Api['getSlowBuilds']>
): ReturnType<Api['getSlowBuilds']> {
    return observabilityBuildTimings().getSlowBuilds(...args);
}

export function querySlowBuilds(
    ...args: Parameters<Api['querySlowBuilds']>
): ReturnType<Api['querySlowBuilds']> {
    return observabilityBuildTimings().querySlowBuilds(...args);
}

export function getSlowBuildStats(
    ...args: Parameters<Api['getSlowBuildStats']>
): ReturnType<Api['getSlowBuildStats']> {
    return observabilityBuildTimings().getSlowBuildStats(...args);
}

export function resetSlowBuilds(
    ...args: Parameters<Api['resetSlowBuilds']>
): void {
    observabilityBuildTimings().resetSlowBuilds(...args);
}
