import {createHash} from 'node:crypto';

import {
    ORGANIZATION_CANCEL_DELETION_REQUEST_PARAMS,
    ORGANIZATION_DELETION_OWNER_PARAMS,
    ORGANIZATION_LIST_DELETION_REQUESTS_PARAMS,
    ORGANIZATION_REQUEST_DELETION_PARAMS,
    type OrganizationDeletionRequest,
    type OrganizationDeletionRequestList,
    type OrganizationListDeletionRequestsParams,
    type OrganizationRequestDeletionParams
} from '@contracts/organization';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {organization} from '@modules/organization/public/facade/organization.facade';
import {Injectable} from '@nestjs/common';
import {DEV_MODE, isZitadelConfigured} from '@platform/config';
import {
    fmPlatformAdminRole,
    zitadelPublicIssuerUrl
} from '@platform/config/services/configZitadel.service';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    getDeploymentTopology,
    identityDirectory
} from '../../../identity-access/application/utils/identity';
import {OrganizationDeletionWorker} from '../workers/organizationDeletionWorker';

import type {Caller} from '@platform/rpc/Caller';

function caller(sender: Caller) {
    if (
        sender.getPrincipalType() !== 'user' ||
        sender.getCredentialId() !== undefined ||
        sender.getCredentialBoundary() !== undefined ||
        !identityAccess.canManageOrganizationSettings(sender)
    )
        throw RpcError.PermissionDenied(sender.isAuthenticated());
    const organizationId = requireOrganizationId(sender);
    const actorId = sender.getUserId();
    if (!actorId) throw RpcError.Unauthorized();
    return {organizationId, actorId};
}

async function callRequestMethod<T>(
    method: string,
    params: Record<string, unknown>
): Promise<T> {
    const response = await callMethod(method, params);
    const result = response?.rows?.[0]?.result as {error?: string} | undefined;
    if (!result || typeof result !== 'object') {
        throw new DomainError('OperationFailed');
    }
    if (result.error === 'not_found')
        throw DomainError.notFound('organization_deletion_request');
    if (result.error === 'owner_required')
        throw new DomainError('PermissionDenied');
    if (
        result.error === 'idempotency_conflict' ||
        result.error === 'pending_request_exists' ||
        result.error === 'confirmation_mismatch' ||
        result.error === 'irreversible_operation' ||
        result.error === 'owner_already_assigned'
    ) {
        throw new DomainError('ResourceConflict', {
            details: {reason: result.error}
        });
    }
    if (result.error)
        throw new DomainError('OperationFailed', {
            details: {reason: result.error}
        });
    return result as T;
}

interface DeletionReceiptRecovery {
    operations: OrganizationDeletionRequest[];
    nextCursor: string | null;
}

/** The deletion request and eligibility calls that read the deletion worker's readiness. */
interface OrganizationDeletionRequestsContract {
    requestDeletion(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequest>;
    getDeletionEligibility(
        params: unknown,
        sender: Caller
    ): Promise<DeletionEligibility>;
}

/** Whether the caller may request deletion now, why not, and the deletion owner. */
interface DeletionEligibility {
    eligible: boolean;
    reason: string;
    ownerUserId: string | null;
}

/** Admits organization deletion requests and answers deletion eligibility. */
@Injectable()
export class OrganizationDeletionRequests
    implements OrganizationDeletionRequestsContract
{
    public constructor(
        private readonly deletionWorker: OrganizationDeletionWorker
    ) {}

    public async requestDeletion(
        params: unknown,
        sender: Caller
    ): Promise<OrganizationDeletionRequest> {
        const {organizationId, actorId} = caller(sender);
        const input = validateOrThrow<OrganizationRequestDeletionParams>(
            params,
            ORGANIZATION_REQUEST_DELETION_PARAMS
        );
        const issuer = verifiedIssuer();
        await requireCurrentHuman(actorId, organizationId);
        const current = await organization.restoreCurrentUserAuthority(
            organization.snapshotJobAuthority(sender, organizationId, 'update')
        );
        if (!current || !identityAccess.canManageOrganizationSettings(current))
            throw new DomainError('PermissionDenied');
        const readiness = await this.deletionWorker.getDeletionReadiness();
        if (!readiness.ready)
            throw new DomainError('OperationFailed', {
                details: {reason: readiness.reason}
            });
        const scope = await callRequestMethod<{ready: boolean; reason: string}>(
            'organization.fn_deletion_scope_readiness',
            {p_organization_id: organizationId}
        );
        if (!scope.ready)
            throw new DomainError('OperationFailed', {
                details: {reason: scope.reason}
            });
        const keyDigest = createHash('sha256')
            .update(
                JSON.stringify([organizationId, actorId, input.idempotencyKey])
            )
            .digest('hex');
        const intentDigest = createHash('sha256')
            .update(
                JSON.stringify({
                    kind: 'organization_deletion',
                    scopeVersion: input.scopeVersion,
                    confirmation: input.confirmation,
                    organizationName: input.organizationName
                })
            )
            .digest('hex');
        const result = await callRequestMethod<{
            request: OrganizationDeletionRequest;
        }>('organization.fn_deletion_request_admit', {
            p_organization_id: organizationId,
            p_actor_id: actorId,
            p_key_digest: keyDigest,
            p_intent_digest: intentDigest,
            p_organization_name: input.organizationName,
            p_verified_issuer: issuer,
            p_activation_ready: readiness.ready,
            p_recovery_digest: createHash('sha256')
                .update(JSON.stringify([issuer, actorId, input.idempotencyKey]))
                .digest('hex')
        });
        if (!result.request) throw new DomainError('OperationFailed');
        await this.deletionWorker.installAdmissionFence({
            operationId: result.request.id,
            subject: actorId,
            issuer
        });
        return result.request;
    }

    public async getDeletionEligibility(
        params: unknown,
        sender: Caller
    ): Promise<DeletionEligibility> {
        const {organizationId, actorId} = caller(sender);
        validateOrThrow<Record<string, never>>(params, {
            type: 'object',
            additionalProperties: false
        });
        const owner = await callRequestMethod<{
            ownerUserId: string | null;
            fenced: boolean;
        }>('organization.fn_deletion_owner_get', {
            p_organization_id: organizationId
        });
        if (owner.fenced)
            return {
                eligible: false,
                reason: 'organization_deleting',
                ownerUserId: owner.ownerUserId
            };
        if (owner.ownerUserId !== actorId)
            return {
                eligible: false,
                reason: 'owner_required',
                ownerUserId: owner.ownerUserId
            };
        const readiness = await this.deletionWorker.getDeletionReadiness();
        if (!readiness.ready)
            return {
                eligible: false,
                reason: readiness.reason,
                ownerUserId: owner.ownerUserId
            };
        try {
            verifiedIssuer();
            await requireCurrentHuman(actorId, organizationId);
            const current = await organization.restoreCurrentUserAuthority(
                organization.snapshotJobAuthority(
                    sender,
                    organizationId,
                    'update'
                )
            );
            if (
                !current ||
                !identityAccess.canManageOrganizationSettings(current)
            )
                return {
                    eligible: false,
                    reason: 'current_authority_required',
                    ownerUserId: owner.ownerUserId
                };
        } catch {
            return {
                eligible: false,
                reason: 'identity_unavailable',
                ownerUserId: owner.ownerUserId
            };
        }
        const scope = await callRequestMethod<{ready: boolean; reason: string}>(
            'organization.fn_deletion_scope_readiness',
            {p_organization_id: organizationId}
        );
        return {
            eligible: scope.ready,
            reason: scope.ready ? 'ready' : scope.reason,
            ownerUserId: owner.ownerUserId
        };
    }
}

export async function listDeletionRequests(
    params: unknown,
    sender: Caller
): Promise<OrganizationDeletionRequestList> {
    const {organizationId, actorId} = caller(sender);
    const input = validateOrThrow<OrganizationListDeletionRequestsParams>(
        params,
        ORGANIZATION_LIST_DELETION_REQUESTS_PARAMS
    );
    const result = await callRequestMethod<OrganizationDeletionRequestList>(
        'organization.fn_deletion_request_list',
        {
            p_organization_id: organizationId,
            p_actor_id: actorId,
            p_limit: input.limit ?? 20,
            p_cursor: input.cursor ?? null
        }
    );
    if (!Array.isArray(result.requests) || !('nextCursor' in result)) {
        throw new DomainError('OperationFailed');
    }
    return result;
}

export async function cancelDeletionRequest(
    params: unknown,
    sender: Caller
): Promise<OrganizationDeletionRequest> {
    const {organizationId, actorId} = caller(sender);
    const input = validateOrThrow<{requestId: string}>(
        params,
        ORGANIZATION_CANCEL_DELETION_REQUEST_PARAMS
    );
    const result = await callRequestMethod<{
        request: OrganizationDeletionRequest;
    }>('organization.fn_deletion_request_cancel', {
        p_organization_id: organizationId,
        p_actor_id: actorId,
        p_request_id: input.requestId
    });
    if (!result.request) throw new DomainError('OperationFailed');
    return result.request;
}

function verifiedIssuer(): string {
    const issuer = zitadelPublicIssuerUrl();
    if (DEV_MODE || !isZitadelConfigured() || !issuer)
        throw new DomainError('OperationFailed', {
            details: {reason: 'identity_unavailable'}
        });
    return issuer;
}

async function requireCurrentHuman(
    userId: string,
    organizationId: string
): Promise<void> {
    const kind = await identityDirectory.getUserKind(userId);
    if (
        !kind ||
        kind.machine ||
        !(await identityDirectory.userAccountActive(userId)) ||
        !(await identityDirectory.userBelongsToTenant({
            userId,
            tenantId: organizationId
        }))
    )
        throw new DomainError('PermissionDenied');
}

export async function assignDeletionOwner(
    params: unknown,
    sender: Caller
): Promise<{ownerUserId: string}> {
    const {organizationId, actorId} = caller(sender);
    const input = validateOrThrow<{userId: string}>(
        params,
        ORGANIZATION_DELETION_OWNER_PARAMS
    );
    const issuer = verifiedIssuer();
    const {platformOrgId} = getDeploymentTopology();
    if (
        !platformOrgId ||
        !identityAccess.canUsePlatformAdmin(sender) ||
        !(await identityDirectory.userBelongsToTenant({
            userId: actorId,
            tenantId: platformOrgId
        })) ||
        !(await identityDirectory.userAccountActive(actorId)) ||
        !(await identityDirectory.hasInstanceAdministratorRole({
            userId: actorId,
            roleKey: fmPlatformAdminRole()
        }))
    )
        throw new DomainError('PermissionDenied');
    const actorKind = await identityDirectory.getUserKind(actorId);
    if (!actorKind || actorKind.machine)
        throw new DomainError('PermissionDenied');
    await requireCurrentHuman(input.userId, organizationId);
    return callRequestMethod('organization.fn_deletion_owner_set', {
        p_organization_id: organizationId,
        p_actor_id: actorId,
        p_subject_id: input.userId,
        p_verified_issuer: issuer,
        p_initial: true
    });
}

export async function transferDeletionOwner(
    params: unknown,
    sender: Caller
): Promise<{ownerUserId: string}> {
    const {organizationId, actorId} = caller(sender);
    const input = validateOrThrow<{userId: string}>(
        params,
        ORGANIZATION_DELETION_OWNER_PARAMS
    );
    const issuer = verifiedIssuer();
    await requireCurrentHuman(actorId, organizationId);
    await requireCurrentHuman(input.userId, organizationId);
    const current = await organization.restoreCurrentUserAuthority(
        organization.snapshotJobAuthority(sender, organizationId, 'update')
    );
    if (!current || !identityAccess.canManageOrganizationSettings(current))
        throw new DomainError('PermissionDenied');
    return callRequestMethod('organization.fn_deletion_owner_set', {
        p_organization_id: organizationId,
        p_actor_id: actorId,
        p_subject_id: input.userId,
        p_verified_issuer: issuer,
        p_initial: false
    });
}

export async function getDeletionReceipt(input: {
    operationId: string;
    subject: string;
    issuer: string;
}): Promise<OrganizationDeletionRequest> {
    if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            input.operationId
        ) ||
        !input.subject ||
        input.subject.length > 120 ||
        !input.issuer ||
        input.issuer.length > 2048
    )
        throw RpcError.NotFound('organization_deletion_request');
    // The receipt route passes errors to the Express handler, which only knows RpcError.
    const result = await callRequestMethod<{
        request: OrganizationDeletionRequest;
    }>('organization.fn_deletion_receipt', {
        p_operation_id: input.operationId,
        p_subject: input.subject,
        p_issuer: input.issuer
    }).catch((err: unknown) => {
        throw err instanceof DomainError ? RpcError.fromDomainError(err) : err;
    });
    if (!result.request) throw RpcError.Domain('OperationFailed');
    return result.request;
}

export async function recoverDeletionReceipts(input: {
    subject: string;
    issuer: string;
    idempotencyKey: string;
    limit?: number;
    cursor?: string;
}): Promise<DeletionReceiptRecovery> {
    const params = validateOrThrow<typeof input>(input, {
        type: 'object',
        properties: {
            subject: {type: 'string', minLength: 1, maxLength: 120},
            issuer: {type: 'string', minLength: 1, maxLength: 2048},
            idempotencyKey: {
                type: 'string',
                minLength: 8,
                maxLength: 128,
                pattern: '^[A-Za-z0-9_-]+$'
            },
            limit: {type: 'integer', minimum: 1, maximum: 100},
            cursor: {type: 'string', format: 'uuid'}
        },
        required: ['subject', 'issuer', 'idempotencyKey'],
        additionalProperties: false
    });
    try {
        return await callRequestMethod(
            'organization.fn_deletion_receipt_recover',
            {
                p_subject: params.subject,
                p_issuer: params.issuer,
                p_recovery_digest: createHash('sha256')
                    .update(
                        JSON.stringify([
                            params.issuer,
                            params.subject,
                            params.idempotencyKey
                        ])
                    )
                    .digest('hex'),
                p_limit: params.limit ?? 20,
                p_cursor: params.cursor ?? null
            }
        );
    } catch (err: unknown) {
        throw err instanceof DomainError ? RpcError.fromDomainError(err) : err;
    }
}
