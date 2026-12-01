import {McpError} from '../types/aiAssistantMcp.error';
import {TASKS_EXTENSION} from './aiAssistantMcpTasks.util';

/** The -32021 a client gets for a task method it never declared. */
export function missingTasksCapability(): McpError {
    return new McpError(
        'missing_required_client_capability',
        'Missing required client capability',
        {details: {requiredCapabilities: {extensions: {[TASKS_EXTENSION]: {}}}}}
    );
}

/** A task that does not exist for this caller: invalid params (-32602). */
export function taskNotFound(): McpError {
    return new McpError('invalid_params', 'Task not found');
}

/** The taskId of a tasks/* request, or invalid params. */
export function readTaskId(params: {taskId?: unknown} | undefined): string {
    const taskId = params?.taskId;
    if (typeof taskId !== 'string' || !taskId) throw taskNotFound();
    return taskId;
}
