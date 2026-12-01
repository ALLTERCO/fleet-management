import {
    callMethod,
    extractScalarBoolean
} from '@platform/database/PostgresProvider';

import {
    automationFromJson,
    firstRow
} from '../../../application/utils/automationScopedAutomationInvocationRepository.util';

import type {
    ScopedAutomationInvocationClaim,
    ScopedAutomationInvocationIdentity,
    ScopedAutomationInvocationResult
} from '../../../application/types/automationScopedAutomationInvocationRepository.types';
import type {CallDb} from '../../../application/types/automationScopedAutomationInvocationRepositoryNodeRed.types';

export function createScopedAutomationInvocationRepository(
    callDb: CallDb = callMethod
) {
    return {
        async claim(
            input: ScopedAutomationInvocationIdentity
        ): Promise<ScopedAutomationInvocationClaim> {
            const result = await callDb(
                'fm.fn_scoped_automation_invocation_claim',
                {
                    p_id: input.id,
                    p_tenant_id: input.tenantId,
                    p_token_hash: input.tokenHash,
                    p_invocation_id: input.invocationId
                }
            );
            const row = firstRow(result);
            if (!row || row.status === 'not_found') {
                return {status: 'not_found'};
            }
            if (row.status === 'busy') return {status: 'busy'};
            if (!row.automation_json) {
                throw new Error('scoped automation claim omitted automation');
            }
            const automation = automationFromJson(row.automation_json);
            if (row.status === 'denied') return {status: 'denied', automation};
            if (row.status === 'completed') {
                if (!row.result_json) {
                    throw new Error('completed invocation omitted result');
                }
                return {
                    status: 'completed',
                    automation,
                    result: row.result_json
                };
            }
            return {status: 'claimed', automation};
        },

        async finish(
            input: ScopedAutomationInvocationIdentity & {
                result: ScopedAutomationInvocationResult;
                denied?: boolean;
            }
        ): Promise<boolean> {
            const result = await callDb(
                'fm.fn_scoped_automation_invocation_finish',
                {
                    p_id: input.id,
                    p_tenant_id: input.tenantId,
                    p_token_hash: input.tokenHash,
                    p_invocation_id: input.invocationId,
                    p_result: JSON.stringify(input.result),
                    p_denied: input.denied ?? false
                }
            );
            return extractScalarBoolean(result);
        }
    };
}

export const scopedAutomationInvocationRepository =
    createScopedAutomationInvocationRepository();
