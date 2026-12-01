import {randomUUID} from 'node:crypto';

import * as postgres from '../../../../../platform/database/PostgresProvider';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {identityDirectory} from '../../utils/identity';

import type {UserKind} from '../../types/identity/IdentityDirectory';
import type {ServiceUserCredentialBinding} from '../zitadel/zitadelHttp';

function fenced(reason: string): RpcError {
    return RpcError.Domain('ResourceConflict', {
        message:
            'Service user organization change needs reconciliation before issuing credentials or moving again',
        details: {reason}
    });
}

export async function tokenFenceGeneration(userId: string): Promise<string> {
    const response = await postgres.callMethod(
        'organization.fn_service_user_token_snapshot',
        {p_user_id: userId}
    );
    const result = response?.rows?.[0]?.result;
    if (!result || typeof result.generation !== 'string')
        throw RpcError.Domain('ServiceUnavailable');
    if (result.pending) throw fenced('service_user_move_pending');
    return result.generation;
}

export async function beginServiceUserMove(
    userId: string,
    organizationId: string
): Promise<string> {
    const operationId = randomUUID();
    const response = await postgres.callMethod(
        'organization.fn_service_user_move_begin',
        {
            p_user_id: userId,
            p_operation_id: operationId,
            p_organization_id: organizationId
        }
    );
    const result = response?.rows?.[0]?.result;
    if (result?.error) throw fenced(result.error);
    if (typeof result?.generation !== 'string')
        throw RpcError.Domain('ServiceUnavailable');
    return operationId;
}

export async function endServiceUserMove(
    userId: string,
    operationId: string,
    confirmed: boolean
): Promise<void> {
    const response = await postgres.callMethod(
        'organization.fn_service_user_move_end',
        {
            p_user_id: userId,
            p_operation_id: operationId,
            p_confirmed: confirmed
        }
    );
    if (response?.rows?.[0]?.result?.ended !== true)
        throw fenced('service_user_move_owner_changed');
}

export async function assertTokenFence(
    tx: postgres.QueryTxClient,
    userId: string,
    organizationId: string,
    generation: string
): Promise<void> {
    const rows = await tx.query<{allowed: boolean}>(
        'SELECT organization.fn_service_user_token_commit($1, $2, $3) AS allowed',
        [userId, generation, organizationId]
    );
    if (rows[0]?.allowed !== true)
        throw fenced('service_user_token_generation_changed');
}

export async function captureServiceUserBinding(
    userId: string,
    organizationId: string,
    resolvedKind?: UserKind | null
): Promise<ServiceUserCredentialBinding | undefined> {
    const kind =
        resolvedKind === undefined
            ? await identityDirectory.getUserKind(userId)
            : resolvedKind;
    if (!kind) throw RpcError.NotFound('user');
    if (!kind.machine) return undefined;
    const binding = kind.serviceUserCredentialBinding;
    if (
        kind.organizationId !== organizationId ||
        (binding && binding.organizationId !== organizationId)
    )
        throw RpcError.PermissionDenied(true);
    return binding;
}
