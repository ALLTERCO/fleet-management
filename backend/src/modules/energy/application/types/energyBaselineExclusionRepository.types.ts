export interface BaselineExclusionRow {
    id: number;
    organization_id: string;
    from_day: string;
    to_day: string;
    reason: string;
    created_by: string | null;
    created_at: string;
}

export interface SaveBaselineExclusionDbParams {
    id: number | null;
    organizationId: string;
    fromDay: string;
    toDay: string;
    reason: string;
    createdBy: string;
}

export interface BaselineExclusionChange {
    before: BaselineExclusionRow | null;
    after: BaselineExclusionRow;
}
