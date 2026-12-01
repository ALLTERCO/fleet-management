import type {OperationRecord} from '../types/aiAssistantOperationStore.types';

export function operationEnvelope(operation: OperationRecord) {
    return {
        operationId: operation.id,
        method: operation.method,
        status: operation.status,
        result: operation.result,
        resultTruncated: operation.resultTruncated,
        errorCode: operation.errorCode,
        outcomeSummary: operation.outcomeSummary,
        createdAt: operation.createdAt,
        updatedAt: operation.updatedAt,
        expiresAt: operation.expiresAt
    };
}
