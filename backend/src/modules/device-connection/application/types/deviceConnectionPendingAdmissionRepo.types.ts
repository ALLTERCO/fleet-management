export interface PendingAdmissionRow {
    shelly_id: string;
    organization_id: string;
    group_id: number | null;
    created_by: string | null;
    created_at: string;
    expires_at: string;
    consumed_at: string | null;
    reserved_at: string | null;
}

export interface RecordPendingAdmissionInput {
    shellyId: string;
    organizationId: string;
    groupId?: number;
    createdBy: string;
    ttlSeconds: number;
}
