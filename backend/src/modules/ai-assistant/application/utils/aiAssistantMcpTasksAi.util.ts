import {
    isPlainObject,
    statusMessageOf,
    TASK_POLL_INTERVAL_MS,
    ttlMsOf
} from './aiAssistantMcpTasks.util';

import type {Task} from '../types/aiAssistantMcpTasks.types';
import type {OperationEnvelope} from '../types/aiAssistantMcpTasksAi.types';
import type {OperationStatus} from '../types/aiAssistantOperationStore.types';

const UNSETTLED: ReadonlySet<OperationStatus> = new Set([
    'reserved',
    'running'
]);

// An executor that lost its lease may still record the outcome, so unknown is not final
function settled(operation: OperationEnvelope): boolean {
    if (UNSETTLED.has(operation.status)) return false;
    return !(
        operation.status === 'outcome_unknown' &&
        operation.errorCode === 'executor_lost'
    );
}

/** Whether a tool result is a durable write still running: worth a task. */
export function isUnsettledOperation(
    value: unknown
): value is OperationEnvelope {
    return (
        isPlainObject(value) &&
        typeof value.operationId === 'string' &&
        typeof value.createdAt === 'string' &&
        UNSETTLED.has(value.status as OperationStatus)
    );
}

/** Task view of an operation; a failed write completes with isError, never failed or cancelled */
export function taskOf(operation: OperationEnvelope): Task {
    const statusMessage = statusMessageOf(operation);
    return {
        taskId: operation.operationId,
        status: settled(operation) ? 'completed' : 'working',
        ...(statusMessage ? {statusMessage} : {}),
        createdAt: operation.createdAt,
        lastUpdatedAt: operation.updatedAt,
        ttlMs: ttlMsOf(operation),
        pollIntervalMs: TASK_POLL_INTERVAL_MS
    };
}
