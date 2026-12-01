import type {
    FirmwareAutoUpdateCandidate,
    FirmwareAutoUpdateChannel,
    FirmwareAutoUpdateJobGroup,
    FirmwareAutoUpdateJobRef,
    FirmwareAutoUpdateResult,
    FirmwareAutoUpdateRunSummary,
    FirmwareAutoUpdateStatus
} from '../types/firmwareAutoUpdate.types';

export function groupAutoUpdateCandidates(
    candidates: readonly FirmwareAutoUpdateCandidate[]
): FirmwareAutoUpdateJobGroup[] {
    const grouped = new Map<string, FirmwareAutoUpdateJobGroup>();

    for (const candidate of candidates) {
        const key = `${candidate.tenantId}:${candidate.channel}`;
        const group =
            grouped.get(key) ??
            createAutoUpdateJobGroup(candidate.tenantId, candidate.channel);
        group.shellyIDs.push(candidate.shellyID);
        grouped.set(key, group);
    }

    return [...grouped.values()].map(sortAutoUpdateJobGroup);
}

export function summarizeAutoUpdateRun(
    results: readonly FirmwareAutoUpdateResult[],
    jobs: readonly FirmwareAutoUpdateJobRef[]
): FirmwareAutoUpdateRunSummary {
    return {
        checked: results.length,
        queued: countResults(results, 'queued'),
        skipped: countResults(results, 'skipped'),
        failed: countResults(results, 'failed'),
        jobs: [...jobs],
        results: [...results]
    };
}

/** Slices each tenant and channel group so one run cannot become a single all-or-nothing job for a whole fleet. */
export function chunkAutoUpdateGroups(
    groups: readonly FirmwareAutoUpdateJobGroup[],
    maxDevicesPerJob: number
): FirmwareAutoUpdateJobGroup[] {
    const cap = Math.max(1, maxDevicesPerJob);
    const chunked: FirmwareAutoUpdateJobGroup[] = [];
    for (const group of groups) {
        for (let i = 0; i < group.shellyIDs.length; i += cap) {
            chunked.push({
                tenantId: group.tenantId,
                channel: group.channel,
                shellyIDs: group.shellyIDs.slice(i, i + cap)
            });
        }
    }
    return chunked;
}

function createAutoUpdateJobGroup(
    tenantId: string,
    channel: FirmwareAutoUpdateChannel
): FirmwareAutoUpdateJobGroup {
    return {
        tenantId,
        channel,
        shellyIDs: []
    };
}

function sortAutoUpdateJobGroup(
    group: FirmwareAutoUpdateJobGroup
): FirmwareAutoUpdateJobGroup {
    return {
        ...group,
        shellyIDs: [...group.shellyIDs].sort()
    };
}

function countResults(
    results: readonly FirmwareAutoUpdateResult[],
    status: FirmwareAutoUpdateStatus
): number {
    return results.filter((result) => result.status === status).length;
}
