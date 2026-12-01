// Tally topology nodes by health status — single home for the health-strip
// counts so callers never re-implement the reduce.

import type {ModuleStatus} from '@/types/topology';

export function countByStatus(
    nodes: ReadonlyArray<{status: ModuleStatus}>
): Record<ModuleStatus, number> {
    const counts: Record<ModuleStatus, number> = {
        healthy: 0,
        warning: 0,
        critical: 0,
        unknown: 0
    };
    // Own-key check so missing or prototype-like statuses land in unknown, not NaN.
    for (const node of nodes) {
        counts[Object.hasOwn(counts, node.status) ? node.status : 'unknown']++;
    }
    return counts;
}
