import type {EmStatsBatch, EmStatsRow} from '../types/energyEmStatsQueue.types';
import type {QueuedRow} from '../types/energyEmStatsQueueServices.types';

export function keyOf(row: EmStatsRow): string {
    return `${row.organizationId ?? ''}|${row.deviceId}|${row.tag}|${row.domain}|${row.phase}|${row.channel}`;
}

export function secondOf(row: EmStatsRow): string {
    return `${keyOf(row)}|${row.ts}`;
}

export function newestSecondByKey(
    rows: Iterable<QueuedRow>
): Map<string, number> {
    const newest = new Map<string, number>();
    for (const {row} of rows) {
        const key = keyOf(row);
        const seen = newest.get(key);
        if (seen === undefined || row.ts > seen) newest.set(key, row.ts);
    }
    return newest;
}

export function appendRow(batch: EmStatsBatch, row: EmStatsRow): void {
    batch.p_device.push(row.deviceId);
    if (row.organizationId && !batch.p_organization_id)
        batch.p_organization_id = Array(batch.p_device.length - 1).fill(null);
    batch.p_organization_id?.push(row.organizationId ?? null);
    batch.p_tag.push(row.tag);
    batch.p_domain.push(row.domain);
    batch.p_phase.push(row.phase);
    batch.p_channel.push(row.channel);
    batch.p_ts.push(row.ts);
    batch.p_val.push(row.value);
}

export function emptyBatch(): EmStatsBatch {
    return {
        p_device: [],
        p_tag: [],
        p_domain: [],
        p_phase: [],
        p_channel: [],
        p_ts: [],
        p_val: []
    };
}
