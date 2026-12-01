import {randomUUID} from 'node:crypto';

import {
    asJsonbParam,
    callMethod as callDbMethod
} from '@platform/database/PostgresProvider.js';
import {stableJson} from '@platform/shared/utils/stableJson.js';

import {
    credentialHash,
    firstRow,
    MAX_IDEMPOTENCY_KEY_LENGTH,
    MAX_RECOVERY_CONTEXT_BYTES,
    MAX_TENANT_LENGTH,
    MAX_USER_ID_LENGTH,
    MCP_OPERATION_LEASE_SECONDS,
    MCP_OPERATION_MAINTENANCE_BATCH_SIZE,
    MCP_OPERATION_RETENTION_SECONDS,
    mapOperation,
    normalizedMethod,
    operationFromResult,
    recoveryFromResult,
    requiredText,
    safePersistedMessage,
    scopeParams,
    sha256
} from '../../utils/aiAssistantOperationStore.util';
import {buildReadEnvelope} from './readEnvelope.js';

import type {
    LinkOperationRecoveryJobInput,
    OperationLifecycleStore,
    OperationMaintenanceResult,
    OperationRecord,
    OperationRecoveryRecord,
    OperationRecoveryRegistration,
    OperationStore,
    RecordDefinitiveOperationFailureInput,
    RecordOperationOutcomeUnknownInput,
    RecordOperationSuccessInput,
    RegisterOperationRecoveryInput,
    ReserveOperationInput,
    ReserveOperationResult,
    ScopedOperationInput
} from '../../types/aiAssistantOperationStore.types';
import type {
    CanExecuteDbRow,
    MaintenanceDbRow,
    OperationStoreDeps,
    RecoveryJobDbRow,
    ReleaseDbRow,
    ReserveDbRow
} from '../../types/aiAssistantOperationStoreAi.types';

function recoveryParams(
    recovery: OperationRecoveryRegistration
): Record<string, unknown> {
    const context = stableJson(recovery.context);
    if (Buffer.byteLength(context, 'utf8') > MAX_RECOVERY_CONTEXT_BYTES) {
        throw new Error('operation recovery context exceeds 32768 bytes');
    }
    return {
        p_recovery_adapter: recovery.adapter,
        p_recovery_context: asJsonbParam(recovery.context)
    };
}

export function createOperationStore(
    deps: OperationStoreDeps
): OperationStore & OperationLifecycleStore {
    const executorId = requiredText(
        deps.executorId ?? randomUUID(),
        'executorId',
        36
    );
    const activeOperationIds = new Set<string>();
    let maintenanceSnapshot: string[] | null = null;
    let maintenanceCursor = 0;

    async function get(
        input: ScopedOperationInput
    ): Promise<OperationRecord | null> {
        const result = await deps.callMethod(
            'fm.fn_mcp_operation_get',
            scopeParams(input)
        );
        return operationFromResult(result);
    }

    async function reserve(
        input: ReserveOperationInput
    ): Promise<ReserveOperationResult> {
        const tenantId = requiredText(
            input.tenantId,
            'tenantId',
            MAX_TENANT_LENGTH
        );
        const userId = requiredText(
            input.principal.userId,
            'principal.userId',
            MAX_USER_ID_LENGTH
        );
        const idempotencyKey = requiredText(
            input.idempotencyKey,
            'idempotencyKey',
            MAX_IDEMPOTENCY_KEY_LENGTH
        );
        const method = normalizedMethod(input.method);
        const result = await deps.callMethod('fm.fn_mcp_operation_reserve', {
            p_id: deps.newId(),
            p_organization_id: tenantId,
            p_principal_user_id: userId,
            p_credential_identity_hash: credentialHash(input.principal),
            p_idempotency_key_hash: sha256(idempotencyKey),
            p_method: method,
            p_params_hash: sha256(stableJson(input.params)),
            p_retention_seconds: MCP_OPERATION_RETENTION_SECONDS
        });
        const row = firstRow<ReserveDbRow>(result);
        if (!row) {
            throw new Error('MCP operation reservation returned no row');
        }
        return {
            created: row.created,
            bindingMatched: row.binding_matched,
            ...(row.operation ? {operation: mapOperation(row.operation)} : {})
        };
    }

    async function start(
        input: ScopedOperationInput
    ): Promise<OperationRecord | null> {
        const result = await deps.callMethod('fm.fn_mcp_operation_claim', {
            ...scopeParams(input),
            p_executor_id: executorId,
            p_lease_seconds: MCP_OPERATION_LEASE_SECONDS
        });
        const operation = operationFromResult(result);
        if (operation) activeOperationIds.add(operation.id);
        return operation;
    }

    async function canExecute(input: ScopedOperationInput): Promise<boolean> {
        const result = await deps.callMethod(
            'fm.fn_mcp_operation_can_execute',
            {
                ...scopeParams(input),
                p_executor_id: executorId
            }
        );
        return firstRow<CanExecuteDbRow>(result)?.can_execute === true;
    }

    async function registerRecovery(
        input: RegisterOperationRecoveryInput
    ): Promise<OperationRecoveryRecord | null> {
        const result = await deps.callMethod(
            'fm.fn_mcp_operation_register_recovery',
            {
                ...scopeParams(input),
                ...recoveryParams(input.recovery)
            }
        );
        return recoveryFromResult(result);
    }

    async function getRecovery(
        input: ScopedOperationInput
    ): Promise<OperationRecoveryRecord | null> {
        const result = await deps.callMethod(
            'fm.fn_mcp_operation_recovery_get',
            scopeParams(input)
        );
        return recoveryFromResult(result);
    }

    async function linkRecoveryJob(
        input: LinkOperationRecoveryJobInput
    ): Promise<OperationRecoveryRecord | null> {
        const result = await deps.callMethod(
            'fm.fn_mcp_operation_link_recovery_job',
            {
                ...scopeParams(input),
                p_executor_id: executorId,
                p_job_id: requiredText(input.jobId, 'jobId', 64)
            }
        );
        return recoveryFromResult(result);
    }

    async function findRecoveryJob(
        input: ScopedOperationInput
    ): Promise<string | null> {
        const result = await deps.callMethod(
            'fm.fn_mcp_operation_find_recovery_job',
            scopeParams(input)
        );
        return firstRow<RecoveryJobDbRow>(result)?.job_id ?? null;
    }

    function finishExecution(input: ScopedOperationInput): void {
        activeOperationIds.delete(input.operationId);
    }

    async function recordSuccess(
        input: RecordOperationSuccessInput
    ): Promise<OperationRecord | null> {
        try {
            const operation = await get(input);
            const canSettleLate =
                operation?.status === 'outcome_unknown' &&
                operation.errorCode === 'executor_lost';
            if (operation?.status !== 'running' && !canSettleLate) return null;
            const envelope = buildReadEnvelope(
                operation.method,
                input.result ?? null
            );
            const result = await deps.callMethod(
                'fm.fn_mcp_operation_settle_success',
                {
                    ...scopeParams(input),
                    p_executor_id: executorId,
                    p_result: asJsonbParam(envelope.result),
                    p_result_truncated: envelope.truncated
                }
            );
            return operationFromResult(result);
        } finally {
            finishExecution(input);
        }
    }

    async function recordDefinitiveFailure(
        input: RecordDefinitiveOperationFailureInput
    ): Promise<OperationRecord | null> {
        try {
            const result = await deps.callMethod(
                'fm.fn_mcp_operation_settle_failure',
                {
                    ...scopeParams(input),
                    p_executor_id: executorId,
                    p_error_code: safePersistedMessage(
                        input.errorCode,
                        'errorCode'
                    ),
                    p_outcome_summary: safePersistedMessage(
                        input.summary,
                        'summary'
                    )
                }
            );
            return operationFromResult(result);
        } finally {
            finishExecution(input);
        }
    }

    async function recordOutcomeUnknown(
        input: RecordOperationOutcomeUnknownInput
    ): Promise<OperationRecord | null> {
        try {
            const result = await deps.callMethod(
                'fm.fn_mcp_operation_settle_unknown',
                {
                    ...scopeParams(input),
                    p_executor_id: executorId,
                    p_outcome_summary: safePersistedMessage(
                        input.summary,
                        'summary'
                    )
                }
            );
            return operationFromResult(result);
        } finally {
            finishExecution(input);
        }
    }

    async function maintain(): Promise<OperationMaintenanceResult> {
        if (!maintenanceSnapshot) {
            maintenanceSnapshot = Array.from(activeOperationIds);
            maintenanceCursor = 0;
        }
        const nextCursor = Math.min(
            maintenanceCursor + MCP_OPERATION_MAINTENANCE_BATCH_SIZE,
            maintenanceSnapshot.length
        );
        const activeIds = maintenanceSnapshot
            .slice(maintenanceCursor, nextCursor)
            .filter((operationId) => activeOperationIds.has(operationId));
        const moreActive = nextCursor < maintenanceSnapshot.length;
        const result = await deps.callMethod('fm.fn_mcp_operation_maintain', {
            p_executor_id: executorId,
            p_active_operation_ids: activeIds,
            p_recover_owned: !moreActive,
            p_lease_seconds: MCP_OPERATION_LEASE_SECONDS,
            p_batch_size: MCP_OPERATION_MAINTENANCE_BATCH_SIZE
        });
        const row = firstRow<MaintenanceDbRow>(result);
        if (!row) throw new Error('MCP operation maintenance returned no row');
        maintenanceCursor = nextCursor;
        if (!moreActive) {
            maintenanceSnapshot = null;
            maintenanceCursor = 0;
        }
        return {
            leasesRenewed: Number(row.leases_renewed),
            orphaned: Number(row.orphaned),
            purged: Number(row.purged),
            moreActive
        };
    }

    async function release(): Promise<number> {
        const result = await deps.callMethod('fm.fn_mcp_operation_release', {
            p_executor_id: executorId,
            p_batch_size: MCP_OPERATION_MAINTENANCE_BATCH_SIZE
        });
        const row = firstRow<ReleaseDbRow>(result);
        if (!row) throw new Error('MCP operation release returned no row');
        return Number(row.released);
    }

    return {
        reserve,
        get,
        start,
        canExecute,
        finishExecution,
        registerRecovery,
        getRecovery,
        linkRecoveryJob,
        findRecoveryJob,
        recordSuccess,
        recordDefinitiveFailure,
        recordOutcomeUnknown,
        maintain,
        release
    };
}

const defaultStore = createOperationStore({
    callMethod: callDbMethod,
    newId: randomUUID
});

export const reserveOperation = defaultStore.reserve;
export const getOperation = defaultStore.get;
export const startOperation = defaultStore.start;
export const canExecuteOperation = defaultStore.canExecute;
export const finishOperationExecution = defaultStore.finishExecution;
export const registerOperationRecovery = defaultStore.registerRecovery;
export const getOperationRecovery = defaultStore.getRecovery;
export const linkOperationRecoveryJob = defaultStore.linkRecoveryJob;
export const findOperationRecoveryJob = defaultStore.findRecoveryJob;
export const recordOperationSuccess = defaultStore.recordSuccess;
export const recordDefinitiveOperationFailure =
    defaultStore.recordDefinitiveFailure;
export const recordOperationOutcomeUnknown = defaultStore.recordOutcomeUnknown;
export const maintainOperationLeases = defaultStore.maintain;
export const releaseOperationLeases = defaultStore.release;
