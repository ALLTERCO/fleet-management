// Operator baseline exclusions; stored functions own tenant scoping and audit evidence

import {callMethod, type DbResult} from '@platform/database/PostgresProvider';

import {
    asRecord,
    mapRow
} from '../../application/utils/energyBaselineExclusionRepository.util';

import type {
    BaselineExclusionChange,
    BaselineExclusionRow,
    SaveBaselineExclusionDbParams
} from '../../application/types/energyBaselineExclusionRepository.types';

export async function listBaselineExclusions(
    organizationId: string
): Promise<BaselineExclusionRow[]> {
    const result = await callMethod('fm.fn_list_baseline_exclusions', {
        p_org: organizationId
    });
    return rowsOf(result).map(mapRow);
}

export async function saveBaselineExclusion(
    params: SaveBaselineExclusionDbParams
): Promise<BaselineExclusionChange | null> {
    const result = await callMethod('fm.fn_save_baseline_exclusion', {
        p_id: params.id,
        p_org: params.organizationId,
        p_from_day: params.fromDay,
        p_to_day: params.toDay,
        p_reason: params.reason,
        p_created_by: params.createdBy
    });
    const row = rowsOf(result)[0];
    if (!row) return null;
    return {
        before: row.before_row ? mapRow(asRecord(row.before_row)) : null,
        after: mapRow(asRecord(row.after_row))
    };
}

export async function deleteBaselineExclusion(
    id: number,
    organizationId: string
): Promise<BaselineExclusionRow | null> {
    const result = await callMethod('fm.fn_delete_baseline_exclusion', {
        p_id: id,
        p_org: organizationId
    });
    const removed = rowsOf(result)[0]?.removed_row;
    return removed ? mapRow(asRecord(removed)) : null;
}

function rowsOf(result: unknown): ReadonlyArray<Record<string, unknown>> {
    return (result as DbResult)?.rows ?? [];
}
