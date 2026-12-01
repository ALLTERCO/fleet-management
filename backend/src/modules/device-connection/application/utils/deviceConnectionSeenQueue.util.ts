import type {
    DeviceSeenBatch,
    DeviceSeenRow
} from '../types/deviceIngress/deviceConnectionDeviceSeenQueue.types';

// A device unstamped for two intervals is stale and an unproven connect may take it over
export const DEVICE_SEEN_STAMP_INTERVAL_MS = 120_000;

// The rows of a batch that belong to the given devices, for a retry.
export function seenBatchFor(
    batch: DeviceSeenBatch,
    externalIds: readonly string[]
): DeviceSeenBatch {
    const wanted = new Set(externalIds);
    const keep = batch.p_external
        .map((externalId, i) => (wanted.has(externalId) ? i : -1))
        .filter((i) => i >= 0);
    return {
        p_external: keep.map((i) => batch.p_external[i]),
        p_seen_at: keep.map((i) => batch.p_seen_at[i]),
        p_transport: keep.map((i) => batch.p_transport[i]),
        p_security: keep.map((i) => batch.p_security[i]),
        p_risk: keep.map((i) => batch.p_risk[i]),
        p_credential: keep.map((i) => batch.p_credential[i]),
        ...(batch.fences ? {fences: keep.map((i) => batch.fences?.[i])} : {})
    };
}

export function mergeSeen(
    older: DeviceSeenRow,
    newer: DeviceSeenRow
): DeviceSeenRow {
    const fence = newer.fence ?? older.fence;
    return {
        reportedExternalId: newer.reportedExternalId,
        seenAtMs: Math.max(older.seenAtMs, newer.seenAtMs),
        posture: newer.posture ?? older.posture,
        ...(fence ? {fence} : {})
    };
}

export function failedRow(batch: DeviceSeenBatch, i: number): DeviceSeenRow {
    const transport = batch.p_transport[i];
    const securityModel = batch.p_security[i];
    const riskLevel = batch.p_risk[i];
    const fence = batch.fences?.[i];
    return {
        ...(fence ? {fence} : {}),
        reportedExternalId: batch.p_external[i],
        seenAtMs: Date.parse(batch.p_seen_at[i]),
        posture:
            transport && securityModel && riskLevel
                ? {
                      transport,
                      securityModel,
                      riskLevel,
                      credentialId: batch.p_credential[i]
                  }
                : null
    };
}
