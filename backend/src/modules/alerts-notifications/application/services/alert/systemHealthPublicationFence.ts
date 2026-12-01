import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';

export interface SystemHealthPublicationFence {
    organizationId: string;
    check: string;
    sequence: number;
}

/** What the publication fence scope offers its takers: read the fence of the running work, and run work within a fence. */
export interface SystemHealthPublicationFenceScopeContract {
    currentSystemHealthPublicationFence():
        | SystemHealthPublicationFence
        | undefined;
    withSystemHealthPublicationFence<T>(
        fence: SystemHealthPublicationFence | undefined,
        operation: () => T
    ): T;
}

/** Holds the system health publication fence of the running async work. */
@Injectable()
export class SystemHealthPublicationFenceScope
    implements SystemHealthPublicationFenceScopeContract
{
    private readonly current =
        new AsyncLocalStorage<SystemHealthPublicationFence>();

    public currentSystemHealthPublicationFence():
        | SystemHealthPublicationFence
        | undefined {
        return this.current.getStore();
    }

    public withSystemHealthPublicationFence<T>(
        fence: SystemHealthPublicationFence | undefined,
        operation: () => T
    ): T {
        return fence ? this.current.run(fence, operation) : operation();
    }
}

export async function claimSystemHealthPublication(
    fence: SystemHealthPublicationFence | undefined,
    ruleId: number,
    txId: number
): Promise<boolean> {
    if (!fence) return true;
    const result = await PostgresProvider.callMethod(
        'notifications.fn_system_health_publication_claim',
        {
            p_organization_id: fence.organizationId,
            p_rule_id: ruleId,
            p_check_name: fence.check,
            p_publication_sequence: fence.sequence
        },
        txId
    );
    return result?.rows?.[0]?.accepted === true;
}
export async function readSystemHealthPublicationSequence(): Promise<number> {
    const result = await PostgresProvider.callMethod(
        'notifications.fn_system_health_publication_sequence_max',
        {}
    );
    const sequence = Number(result?.rows?.[0]?.publication_sequence);
    if (!Number.isSafeInteger(sequence) || sequence < 0)
        throw Error('System health publication sequence is unavailable');
    return sequence;
}
