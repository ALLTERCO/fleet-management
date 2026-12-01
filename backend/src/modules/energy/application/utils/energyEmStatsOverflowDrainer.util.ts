import type {EmStatsBatch} from '../types/energyEmStatsQueue.types';

export function sliceBatch(
    batch: EmStatsBatch,
    from: number,
    to: number
): EmStatsBatch {
    return {
        p_device: batch.p_device.slice(from, to),
        p_organization_id: batch.p_organization_id?.slice(from, to),
        p_tag: batch.p_tag.slice(from, to),
        p_domain: batch.p_domain.slice(from, to),
        p_phase: batch.p_phase.slice(from, to),
        p_channel: batch.p_channel.slice(from, to),
        p_ts: batch.p_ts.slice(from, to),
        p_val: batch.p_val.slice(from, to),
        ...(batch.p_period ? {p_period: batch.p_period.slice(from, to)} : {}),
        ...(batch.p_source ? {p_source: batch.p_source} : {})
    };
}

export function isEmStatsBatch(value: unknown): value is EmStatsBatch {
    const b = value as Partial<EmStatsBatch> | null;
    return (
        typeof b === 'object' &&
        b !== null &&
        Array.isArray(b.p_device) &&
        Array.isArray(b.p_ts) &&
        Array.isArray(b.p_val) &&
        b.p_device.length === b.p_ts.length
    );
}
