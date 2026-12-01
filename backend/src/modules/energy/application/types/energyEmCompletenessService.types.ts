export type CompletenessKind = 'missing_records' | 'counter_mismatch';

/** One newly found range, as device_em.fn_em_completeness_check returns it. */
export interface CompletenessFinding {
    kind: CompletenessKind;
    tag: string;
    range_from: string;
    range_to: string;
    expected_wh: number | null;
    stored_wh: number | null;
}

export interface EmCompletenessSettings {
    settleMs: number;
    maxSpanMs: number;
    counterLookbackMs: number;
    counterTolerancePct: number;
}
