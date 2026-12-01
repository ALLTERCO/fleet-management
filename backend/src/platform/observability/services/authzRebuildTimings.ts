import {tuning} from '../../config/tuning';
import {incrementCounter} from './counters';
import {histogram} from './metrics';
import {getLevel} from './samplers';

export type AuthzRebuildQuery =
    | 'group_device_memberships'
    | 'device_memberships'
    | 'location_parents'
    | 'group_location_assignments';

const rebuildSeconds = histogram({
    name: 'fm_authz_rebuild_query_seconds',
    help: 'Wall time of one access-rebuild database read, by query',
    labelNames: ['query'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]
});

/** Times one rebuild read; a read past the slow limit also counts once. */
export async function timeAuthzRebuild<T>(
    query: AuthzRebuildQuery,
    run: () => Promise<T>
): Promise<T> {
    const startMs = performance.now();
    try {
        return await run();
    } finally {
        recordAuthzRebuild(query, performance.now() - startMs);
    }
}

export function recordAuthzRebuild(
    query: AuthzRebuildQuery,
    durationMs: number
): void {
    if (getLevel() < 2) return;
    rebuildSeconds.observe({query}, Math.max(0, durationMs) / 1000);
    if (durationMs > tuning.db.authzRebuildSlowMs) {
        incrementCounter('authz_rebuild_slow_total');
    }
}
