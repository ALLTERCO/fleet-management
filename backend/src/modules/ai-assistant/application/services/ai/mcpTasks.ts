// MCP Tasks extension over durable operations: the task id is the operation id

export const TASK_METHODS: ReadonlySet<string> = new Set([
    'tasks/get',
    'tasks/update',
    'tasks/cancel'
]);
