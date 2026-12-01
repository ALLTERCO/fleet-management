import type {
    AutomationJson,
    InvocationRow
} from '../types/automationScopedAutomationInvocationRepositoryNodeRed.types';
import type {ScopedAutomationExecution} from '../types/automationScopedAutomationRepository.types';

export function automationFromJson(
    row: AutomationJson
): ScopedAutomationExecution {
    return {
        id: row.id,
        name: row.name,
        deviceIds: row.device_ids,
        schedule: row.schedule_json,
        method: row.method,
        params: row.params_json,
        enabled: row.deployment_state === 'active',
        state:
            row.execution_state === 'unknown'
                ? 'unknown'
                : row.deployment_state,
        revision: Number(row.revision),
        flowId: row.flow_id,
        authority: row.authority_json,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString()
    };
}

export function firstRow(result: unknown): InvocationRow | undefined {
    return (result as {rows?: InvocationRow[]})?.rows?.[0];
}
