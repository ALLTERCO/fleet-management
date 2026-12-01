// DB telemetry entry points: the collectors live in observabilityDbStatsCollectors.util, the timers and their state in ObservabilityDbStats.

import {observabilityDbStats} from './ports/dbStats.slot';

import type {DbQuery} from '../utils/observabilityDbStatsCollectors.util';
import type {DbStatsOptions} from './observabilityDbStats.service';

export type {DbQuery, DbStatsOptions};

export function collectDbStats(
    query: DbQuery,
    opts: DbStatsOptions,
    tier: 'all' | 'cheap' | 'expensive'
): Promise<void> {
    return observabilityDbStats().collect(query, opts, tier);
}

export function startDbStats(query: DbQuery, opts: DbStatsOptions): void {
    observabilityDbStats().start(query, opts);
}

export function stopDbStats(): void {
    observabilityDbStats().stop();
}
