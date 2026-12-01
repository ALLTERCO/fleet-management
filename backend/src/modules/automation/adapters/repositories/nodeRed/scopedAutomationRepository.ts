import {
    callMethod,
    extractScalarBoolean
} from '@platform/database/PostgresProvider';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    ownerArgs,
    requireRecord,
    rows,
    toRecord
} from '../../../application/utils/automationScopedAutomationRepository.util';

import type {
    ScopedAutomationDefinition,
    ScopedAutomationRecord
} from '@contracts/scopedautomation';
import type {JobAuthority} from '@modules/organization/public/types/organization.types';
import type {
    ScopedAutomationExecution,
    ScopedAutomationPrincipal
} from '../../../application/types/automationScopedAutomationRepository.types';
import type {
    CallDb,
    ScopedAutomationRow
} from '../../../application/types/automationScopedAutomationRepositoryNodeRed.types';

const defaultCallDb: CallDb = callMethod;

function createScopedAutomationRepository(callDb: CallDb = defaultCallDb) {
    return {
        async createDraft(input: {
            id: string;
            definition: ScopedAutomationDefinition;
            tokenHash: string;
            authority: Extract<JobAuthority, {kind: 'user'}>;
            principal: ScopedAutomationPrincipal;
        }): Promise<ScopedAutomationRecord> {
            const result = await callDb(
                'fm.fn_scoped_automation_create_draft',
                {
                    p_id: input.id,
                    ...ownerArgs(input.principal),
                    p_name: input.definition.name,
                    p_device_ids: input.definition.deviceIds,
                    p_schedule: JSON.stringify(input.definition.schedule),
                    p_method: input.definition.method,
                    p_params: JSON.stringify(input.definition.params ?? {}),
                    p_token_hash: input.tokenHash,
                    p_authority: JSON.stringify(input.authority)
                }
            );
            return requireRecord(result, input.id);
        },

        async list(
            principal: ScopedAutomationPrincipal,
            limit: number,
            offset: number
        ): Promise<{items: ScopedAutomationRecord[]; total: number}> {
            const result = await callDb('fm.fn_scoped_automation_list', {
                ...ownerArgs(principal),
                p_limit: limit,
                p_offset: offset
            });
            const found = rows(result);
            return {
                items: found.map(toRecord),
                total: Number(
                    (found[0] as ScopedAutomationRow & {total_count?: unknown})
                        ?.total_count ?? 0
                )
            };
        },

        async get(
            id: string,
            principal: ScopedAutomationPrincipal
        ): Promise<ScopedAutomationRecord | null> {
            const result = await callDb('fm.fn_scoped_automation_get', {
                p_id: id,
                ...ownerArgs(principal)
            });
            const row = rows(result)[0];
            return row ? toRecord(row) : null;
        },

        async disableForChange(input: {
            id: string;
            expectedRevision: number;
            principal: ScopedAutomationPrincipal;
            definition?: ScopedAutomationDefinition;
            tokenHash?: string;
            authority?: Extract<JobAuthority, {kind: 'user'}>;
        }): Promise<ScopedAutomationRecord> {
            const result = await callDb('fm.fn_scoped_automation_disable', {
                p_id: input.id,
                ...ownerArgs(input.principal),
                p_expected_revision: input.expectedRevision,
                p_definition: input.definition
                    ? JSON.stringify(input.definition)
                    : null,
                p_token_hash: input.tokenHash ?? null,
                p_authority: input.authority
                    ? JSON.stringify(input.authority)
                    : null
            });
            return requireRecord(result, input.id);
        },

        async activate(input: {
            id: string;
            expectedRevision: number;
            flowId: string;
            principal: ScopedAutomationPrincipal;
        }): Promise<ScopedAutomationRecord> {
            const result = await callDb('fm.fn_scoped_automation_activate', {
                p_id: input.id,
                ...ownerArgs(input.principal),
                p_expected_revision: input.expectedRevision,
                p_flow_id: input.flowId
            });
            return requireRecord(result, input.id);
        },

        async remove(input: {
            id: string;
            expectedRevision: number;
            principal: ScopedAutomationPrincipal;
        }): Promise<void> {
            const result = await callDb('fm.fn_scoped_automation_delete', {
                p_id: input.id,
                ...ownerArgs(input.principal),
                p_expected_revision: input.expectedRevision
            });
            if (!extractScalarBoolean(result)) {
                throw new DomainError('ResourceConflict', {
                    message: 'scoped automation changed before deletion'
                });
            }
        },

        async beginExecution(
            id: string,
            tenantId: string,
            tokenHash: string
        ): Promise<ScopedAutomationExecution | null> {
            const result = await callDb('fm.fn_scoped_automation_begin_run', {
                p_id: id,
                p_tenant_id: tenantId,
                p_token_hash: tokenHash
            });
            const row = rows(result)[0];
            if (!row?.authority_json) return null;
            return {...toRecord(row), authority: row.authority_json};
        },

        async finishExecution(id: string, tokenHash: string): Promise<void> {
            await callDb('fm.fn_scoped_automation_finish_run', {
                p_id: id,
                p_token_hash: tokenHash
            });
        }
    };
}

export const scopedAutomationRepository = createScopedAutomationRepository();
