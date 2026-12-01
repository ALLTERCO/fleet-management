export type OperationStatus =
    | 'reserved'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'outcome_unknown';

export interface OperationPrincipal {
    userId: string;
    credentialId: string;
}

export interface OperationRecord {
    id: string;
    tenantId: string;
    principalUserId: string;
    method: string;
    status: OperationStatus;
    result: unknown | null;
    resultTruncated: boolean;
    errorCode: string | null;
    outcomeSummary: string | null;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    updatedAt: string;
    expiresAt: string;
}

export interface ScopedOperationInput {
    tenantId: string;
    principal: OperationPrincipal;
    operationId: string;
}

export interface OperationRecoveryRegistration {
    adapter: OperationRecoveryAdapter;
    context: Record<string, unknown>;
}

export interface OperationRecoveryRecord {
    operation: OperationRecord;
    adapter: OperationRecoveryAdapter;
    context: Record<string, unknown>;
    domainJobId: string | null;
}

export interface OperationMaintenanceResult {
    leasesRenewed: number;
    orphaned: number;
    purged: number;
    moreActive: boolean;
}

export interface OperationLifecycleStore {
    maintain(): Promise<OperationMaintenanceResult>;
    release(): Promise<number>;
}

export interface OperationStore {
    reserve(input: ReserveOperationInput): Promise<ReserveOperationResult>;
    get(input: ScopedOperationInput): Promise<OperationRecord | null>;
    start(input: ScopedOperationInput): Promise<OperationRecord | null>;
    canExecute(input: ScopedOperationInput): Promise<boolean>;
    finishExecution(input: ScopedOperationInput): void;
    registerRecovery?(
        input: RegisterOperationRecoveryInput
    ): Promise<OperationRecoveryRecord | null>;
    getRecovery?(
        input: ScopedOperationInput
    ): Promise<OperationRecoveryRecord | null>;
    linkRecoveryJob?(
        input: LinkOperationRecoveryJobInput
    ): Promise<OperationRecoveryRecord | null>;
    findRecoveryJob?(input: ScopedOperationInput): Promise<string | null>;
    recordSuccess(
        input: RecordOperationSuccessInput
    ): Promise<OperationRecord | null>;
    recordDefinitiveFailure(
        input: RecordDefinitiveOperationFailureInput
    ): Promise<OperationRecord | null>;
    recordOutcomeUnknown(
        input: RecordOperationOutcomeUnknownInput
    ): Promise<OperationRecord | null>;
}

export type OperationRecoveryAdapter =
    | 'backup_job'
    | 'firmware_job'
    | 'file_transfer_finalize';

export interface ReserveOperationInput {
    tenantId: string;
    principal: OperationPrincipal;
    method: string;
    params: Record<string, unknown>;
    idempotencyKey: string;
}

export interface ReserveOperationResult {
    created: boolean;
    bindingMatched: boolean;
    operation?: OperationRecord;
}

export interface RegisterOperationRecoveryInput extends ScopedOperationInput {
    recovery: OperationRecoveryRegistration;
}

export interface LinkOperationRecoveryJobInput extends ScopedOperationInput {
    jobId: string;
}

export interface RecordOperationSuccessInput extends ScopedOperationInput {
    result: unknown;
}

export interface RecordDefinitiveOperationFailureInput
    extends ScopedOperationInput {
    errorCode: string;
    summary: string;
}

export interface RecordOperationOutcomeUnknownInput
    extends ScopedOperationInput {
    summary: string;
}
