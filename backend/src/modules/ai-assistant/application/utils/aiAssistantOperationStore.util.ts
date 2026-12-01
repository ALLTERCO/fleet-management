import {createHash} from 'node:crypto';

import {sanitizeErrorMessageForPersistence} from '@platform/shared/utils/sanitizeErrorMessage.js';

import type {
    OperationPrincipal,
    OperationRecord,
    OperationRecoveryRecord,
    ScopedOperationInput
} from '../types/aiAssistantOperationStore.types';
import type {
    DbResult,
    OperationDbRow,
    OperationRecoveryDbRow,
    OperationResultDbRow
} from '../types/aiAssistantOperationStoreAi.types';

export const MCP_OPERATION_RETENTION_SECONDS = 24 * 60 * 60;

export const MCP_OPERATION_LEASE_SECONDS = 90;

export const MCP_OPERATION_MAINTENANCE_BATCH_SIZE = 200;

export const MAX_TENANT_LENGTH = 120;

export const MAX_USER_ID_LENGTH = 255;

const MAX_CREDENTIAL_ID_LENGTH = 4096;

export const MAX_IDEMPOTENCY_KEY_LENGTH = 4096;

const MAX_METHOD_LENGTH = 250;

const MAX_ERROR_CODE_LENGTH = 100;

const MAX_OUTCOME_SUMMARY_LENGTH = 1000;

export const MAX_RECOVERY_CONTEXT_BYTES = 32 * 1024;

export function requiredText(
    value: string,
    name: string,
    maxLength: number
): string {
    const trimmed = value.trim();
    if (!trimmed) throw new Error(`${name} is required`);
    if (trimmed.length > maxLength) {
        throw new Error(`${name} exceeds ${maxLength} characters`);
    }
    return trimmed;
}

export function normalizedMethod(method: string): string {
    return requiredText(method, 'method', MAX_METHOD_LENGTH).toLowerCase();
}

export function sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function credentialHash(principal: OperationPrincipal): string {
    return sha256(
        requiredText(
            principal.credentialId,
            'principal.credentialId',
            MAX_CREDENTIAL_ID_LENGTH
        )
    );
}

export function scopeParams(
    input: ScopedOperationInput
): Record<string, unknown> {
    return {
        p_id: requiredText(input.operationId, 'operationId', 64),
        p_organization_id: requiredText(
            input.tenantId,
            'tenantId',
            MAX_TENANT_LENGTH
        ),
        p_principal_user_id: requiredText(
            input.principal.userId,
            'principal.userId',
            MAX_USER_ID_LENGTH
        ),
        p_credential_identity_hash: credentialHash(input.principal)
    };
}

export function firstRow<T extends Record<string, unknown>>(
    result: unknown
): T | undefined {
    return (result as DbResult | undefined)?.rows?.[0] as T | undefined;
}

export function operationFromResult(result: unknown): OperationRecord | null {
    const row = firstRow<OperationResultDbRow>(result);
    return row?.operation ? mapOperation(row.operation) : null;
}

export function mapOperation(row: OperationDbRow): OperationRecord {
    return {
        id: row.id,
        tenantId: row.organization_id,
        principalUserId: row.principal_user_id,
        method: row.method,
        status: row.status,
        result: row.result,
        resultTruncated: row.result_truncated,
        errorCode: row.error_code,
        outcomeSummary: row.outcome_summary,
        createdAt: row.created_at,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        updatedAt: row.updated_at,
        expiresAt: row.expires_at
    };
}

export function safePersistedMessage(raw: string, name: string): string {
    const maxLength =
        name === 'errorCode'
            ? MAX_ERROR_CODE_LENGTH
            : MAX_OUTCOME_SUMMARY_LENGTH;
    const required = requiredText(raw, name, 16_384);
    return (
        sanitizeErrorMessageForPersistence(required, maxLength) ??
        'details unavailable'
    );
}

export function recoveryFromResult(
    result: unknown
): OperationRecoveryRecord | null {
    const row = firstRow<OperationRecoveryDbRow>(result);
    if (!row?.operation) return null;
    return {
        operation: mapOperation(row.operation),
        adapter: row.recovery_adapter,
        context: row.recovery_context,
        domainJobId: row.domain_job_id
    };
}
