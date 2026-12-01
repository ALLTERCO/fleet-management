import type {ScopedAutomationRecord} from '@contracts/scopedautomation';
import type {ScopedAutomationPrincipal} from '../types/automationScopedAutomationRepository.types';
import type {ScopedAutomationRow} from '../types/automationScopedAutomationRepositoryNodeRed.types';

export function rows(result: unknown): ScopedAutomationRow[] {
    return ((result as {rows?: ScopedAutomationRow[]})?.rows ?? []).map(
        (row) => row
    );
}

export function toRecord(row: ScopedAutomationRow): ScopedAutomationRecord {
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
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString()
    };
}

export function ownerArgs(principal: ScopedAutomationPrincipal) {
    return {
        p_tenant_id: principal.tenantId,
        p_owner_user_id: principal.userId,
        p_owner_credential_id: principal.credentialId
    };
}

export function requireRecord(
    result: unknown,
    id: string
): ScopedAutomationRecord {
    const row = rows(result)[0];
    if (!row) throw new Error(`scoped automation ${id} was not changed`);
    return toRecord(row);
}
