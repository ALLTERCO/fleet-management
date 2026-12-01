import type {
    OperationRecoveryAdapter,
    OperationStatus
} from './aiAssistantOperationStore.types';

export interface DbResult {
    rows?: ReadonlyArray<Record<string, unknown>>;
}

export interface OperationStoreDeps {
    callMethod(
        method: string,
        params: Record<string, unknown>
    ): Promise<unknown>;
    newId(): string;
    executorId?: string;
}

export interface OperationDbRow {
    id: string;
    organization_id: string;
    principal_user_id: string;
    method: string;
    status: OperationStatus;
    result: unknown | null;
    result_truncated: boolean;
    error_code: string | null;
    outcome_summary: string | null;
    created_at: string;
    started_at: string | null;
    finished_at: string | null;
    updated_at: string;
    expires_at: string;
}

export interface ReserveDbRow extends Record<string, unknown> {
    operation: OperationDbRow | null;
    created: boolean;
    binding_matched: boolean;
}

export interface OperationResultDbRow extends Record<string, unknown> {
    operation: OperationDbRow;
}

export interface CanExecuteDbRow extends Record<string, unknown> {
    can_execute: boolean;
}

export interface MaintenanceDbRow extends Record<string, unknown> {
    leases_renewed: number;
    orphaned: number;
    purged: number;
}

export interface ReleaseDbRow extends Record<string, unknown> {
    released: number;
}

export interface OperationRecoveryDbRow extends Record<string, unknown> {
    operation: OperationDbRow;
    recovery_adapter: OperationRecoveryAdapter;
    recovery_context: Record<string, unknown>;
    domain_job_id: string | null;
}

export interface RecoveryJobDbRow extends Record<string, unknown> {
    job_id: string | null;
}
