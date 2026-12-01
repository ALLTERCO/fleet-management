import type {OperationEnvelope} from '../types/aiAssistantMcpTasksAi.types';

export const TASKS_EXTENSION = 'io.modelcontextprotocol/tasks';

// A durable write settles within the tool deadline or is reconciled; faster polls learn nothing
export const TASK_POLL_INTERVAL_MS = 2_000;

export function isPlainObject(
    value: unknown
): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a request's client capabilities declare the Tasks extension. */
export function declaresTasks(capabilities: unknown): boolean {
    if (!isPlainObject(capabilities)) return false;
    const extensions = capabilities.extensions;
    return (
        isPlainObject(extensions) && isPlainObject(extensions[TASKS_EXTENSION])
    );
}

export function ttlMsOf(operation: OperationEnvelope): number | null {
    const ttl =
        Date.parse(operation.expiresAt) - Date.parse(operation.createdAt);
    return Number.isFinite(ttl) && ttl > 0 ? ttl : null;
}

export function statusMessageOf(
    operation: OperationEnvelope
): string | undefined {
    if (operation.outcomeSummary) return operation.outcomeSummary;
    if (operation.status === 'reserved') return 'Reserved; not started yet.';
    if (operation.status === 'running') return 'The write is running.';
    return undefined;
}
