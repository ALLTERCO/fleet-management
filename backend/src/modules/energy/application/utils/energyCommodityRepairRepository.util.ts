import type {EnergyPreviewCommodityRepairResponse} from '@contracts/energy';

export function ineligibilityReasons(counts: {
    rowCount: number;
    rollupConflictCount: number;
    rawConflictCount: number;
    dirtyCount: number;
}): EnergyPreviewCommodityRepairResponse['ineligibilityReasons'] {
    const reasons: EnergyPreviewCommodityRepairResponse['ineligibilityReasons'] =
        [];
    if (counts.rowCount === 0) reasons.push('no_source_rows');
    if (counts.rollupConflictCount > 0) reasons.push('rollup_conflict');
    if (counts.rawConflictCount > 0) reasons.push('raw_conflict');
    if (counts.dirtyCount > 0) reasons.push('pending_rollup');
    return reasons;
}

export function nullableString(value: unknown): string | null {
    return value == null ? null : String(value);
}
