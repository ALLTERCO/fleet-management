// Service user orchestration; UserComponent owns the RPC decorators.

import {Injectable} from '@nestjs/common';

import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {AUTHZ_SYSTEM_PERSONA_KEYS} from '../../../../../types/api/authzCatalog';
import {
    isResourceNotFound,
    type RpcCallError
} from '../../../../../types/api/errors';
import {authzAuditActor, readyAuthzAuditWriter} from '../../utils/authz/audit';
import {canCrossOrganizationBoundary} from '../../utils/authz/evaluator';
import {serviceUserPrincipal} from '../../utils/authz/principals';
import {PostgresResolverDb} from '../authz/db';
import {disconnectUserSessions} from '../authz/invalidation';
import {invalidateAuthzTenant} from '../authz/runtime';
import {assertOrganizationWritable} from '../ports/writeFence.slot';
import {ZitadelService} from '../zitadel/ZitadelService';
import {evictCachedUserByCredentialId, evictCachedUserByUserId} from './cache';
import {EvictUserSession} from './evictUserSession';
import {
    assertServiceUserAccessAllowed,
    configureServiceUserAccess,
    emptyServiceUserAccess,
    type ServiceUserAssignmentInput
} from './serviceUserAccess';
import {
    beginServiceUserMove,
    endServiceUserMove
} from './serviceUserTokenFence';
import {SessionNotifications} from './sessionNotifications';
import {
    assertTargetNotInstancePrincipal,
    assertTargetOwnedByTenant
} from './tenantGate';
import {TokenStore} from './tokenStore';
import {UserProvisioning} from './userProvisioning';
import {ensureZitadelManagement, requireString} from './validation';
import {guardNotSelf} from './zitadelUserCrud';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {AssignmentScope} from '../../../../../types/api/assignment';

const VALID_ROLES = new Set<string>(AUTHZ_SYSTEM_PERSONA_KEYS);

interface CreateServiceUserParams {
    userName: string;
    name: string;
    description?: unknown;
    role?: unknown;
    groupIds?: unknown;
    assignments?: unknown;
}

async function createServiceUserIdentity(
    zitadelService: ZitadelService,
    params: CreateServiceUserParams,
    ownerOrg: string | undefined
): Promise<{userId: string; userName: string}> {
    try {
        return await zitadelService.createMachineUser({
            userName: params.userName,
            name: params.name,
            description:
                typeof params.description === 'string'
                    ? params.description
                    : undefined,
            organizationId: ownerOrg
        });
    } catch (err) {
        if (err instanceof RpcError) throw err;
        if (isAlreadyExistsError(err)) {
            throw RpcError.InvalidParams(
                `User "${params.userName}" already exists`
            );
        }
        throw RpcError.OperationFailed('create service user', err);
    }
}

interface FinalizeServiceUserInput {
    result: {userId: string; userName: string};
    role?: string;
    ownerOrg?: string;
    accessTenantId?: string;
    groupIds: string[];
    assignments: ServiceUserAssignmentInput[];
    sender: Caller;
}

// Identity-dependent provisioning (role + access); a failure here is rolled
// back. Audit is split out so a logging failure can't tear down a live user.
async function finalizeServiceUser(input: FinalizeServiceUserInput) {
    const {result, accessTenantId, groupIds, assignments} = input;
    const actorId = authzAuditActor(input.sender.getUser());
    return accessTenantId
        ? await configureServiceUserAccess({
              tenantId: accessTenantId,
              actorId,
              userId: result.userId,
              groupIds,
              assignments,
              sender: input.sender
          })
        : emptyServiceUserAccess();
}

// undefined = no org and no access requested; access without a tenant throws.
function resolveAccessTenantId(input: {
    sender: Caller;
    ownerOrg?: string;
    groupIds: string[];
    assignments: ServiceUserAssignmentInput[];
}): string | undefined {
    const hasAccessSetup =
        input.groupIds.length > 0 || input.assignments.length > 0;
    const tenantId = input.ownerOrg ?? input.sender.getOrganizationId();
    if (!tenantId && hasAccessSetup) {
        throw RpcError.InvalidParams(
            'groupIds or assignments require an organization context'
        );
    }
    return tenantId;
}

// The `role` option is a starter persona for the whole organization, written as
// an assignment under the same rules as any other; no Zitadel role is granted.
async function roleAsAssignment(
    role: string | undefined
): Promise<ServiceUserAssignmentInput[]> {
    if (!role) return [];
    const [persona] = await new PostgresResolverDb().getSystemPersonas([role]);
    if (!persona) throw RpcError.InvalidParams(`no persona for role "${role}"`);
    return [{personaId: persona.id, scope: {all: true}}];
}

function normalizeOptionalRole(role: unknown): string | undefined {
    if (role === undefined || role === null) return undefined;
    if (typeof role !== 'string') {
        throw RpcError.InvalidParams('role must be a string');
    }
    const normalized = role.trim();
    if (normalized.length === 0) return undefined;
    if (!VALID_ROLES.has(normalized)) {
        throw RpcError.InvalidParams(
            `Invalid role "${normalized}". Valid: ${[...VALID_ROLES].join(', ')}`
        );
    }
    return normalized;
}

function normalizeOptionalStringArray(field: string, value: unknown): string[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
        throw RpcError.InvalidParams(`${field} must be an array`);
    }
    const values = value.map((item) => {
        if (typeof item !== 'string' || item.trim().length === 0) {
            throw RpcError.InvalidParams(`${field} must contain strings`);
        }
        return item.trim();
    });
    return Array.from(new Set(values));
}

function normalizeAssignments(value: unknown): ServiceUserAssignmentInput[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
        throw RpcError.InvalidParams('assignments must be an array');
    }
    return value.map(normalizeAssignment);
}

function normalizeAssignment(item: unknown): ServiceUserAssignmentInput {
    if (!item || typeof item !== 'object') {
        throw RpcError.InvalidParams('assignments must contain objects');
    }
    const raw = item as {
        personaId?: unknown;
        scope?: unknown;
        reason?: unknown;
        comment?: unknown;
        expiresAt?: unknown;
    };
    if (typeof raw.personaId !== 'string' || !raw.personaId.trim()) {
        throw RpcError.InvalidParams('assignment personaId is required');
    }
    if (!raw.scope || typeof raw.scope !== 'object') {
        throw RpcError.InvalidParams('assignment scope is required');
    }
    return {
        personaId: raw.personaId.trim(),
        scope: raw.scope as AssignmentScope,
        metadata: {
            reason: normalizeOptionalTextField('reason', raw.reason),
            comment: normalizeOptionalTextField('comment', raw.comment),
            expiresAt: normalizeOptionalTextField('expiresAt', raw.expiresAt)
        }
    };
}

function normalizeOptionalTextField(
    field: string,
    value: unknown
): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') {
        throw RpcError.InvalidParams(`assignment ${field} must be a string`);
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? undefined : trimmed;
}

function isAlreadyExistsError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return (
        message.includes('already exists') || message.includes('ALREADY_EXISTS')
    );
}

async function writeServiceUserAudit(input: {
    tenantId: string | null;
    actorId: string;
    operation: 'create' | 'update' | 'delete';
    userId: string;
    userName?: string;
    role?: string | null;
    groupCount?: number;
    assignmentCount?: number;
    revokedScopedPatCount?: number;
    previousOrganizationId?: string;
    organizationId?: string;
}): Promise<void> {
    await readyAuthzAuditWriter().writeUserLifecycleEvent({
        tenantId: input.tenantId,
        actorId: input.actorId,
        operation: input.operation,
        userId: input.userId,
        principalKind: 'service_user',
        userName: input.userName,
        role: input.role,
        groupCount: input.groupCount,
        assignmentCount: input.assignmentCount,
        revokedScopedPatCount: input.revokedScopedPatCount,
        previousOrganizationId: input.previousOrganizationId,
        organizationId: input.organizationId
    });
}

/** What ServiceUsers offers its takers. */
export interface ServiceUsersContract
    extends Pick<
        ServiceUsers,
        | 'listServiceUsers'
        | 'createServiceUser'
        | 'deleteServiceUser'
        | 'setServiceUserOrg'
    > {}

@Injectable()
export class ServiceUsers implements ServiceUsersContract {
    private readonly logger = getLogger('service-users');

    public constructor(
        private readonly sessionNotifications: SessionNotifications,
        private readonly userProvisioning: UserProvisioning,
        private readonly evictUserSession: EvictUserSession,
        private readonly tokenStore: TokenStore,
        private readonly zitadelService: ZitadelService
    ) {}

    async setServiceUserOrg(
        params: {
            userId: string;
            organizationId: string;
        },
        sender?: Caller
    ) {
        requireString('userId', params.userId);
        requireString('organizationId', params.organizationId);
        ensureZitadelManagement();
        const operationId = await beginServiceUserMove(
            params.userId,
            params.organizationId
        );
        let mutationStarted = false;
        let priorOrgId: string | undefined;
        try {
            const metadata = await this.zitadelService.getUserMetadata(
                params.userId,
                {
                    required: true
                }
            );
            priorOrgId = metadata.organizationId || undefined;
            for (const organizationId of new Set([
                priorOrgId,
                params.organizationId
            ])) {
                if (organizationId)
                    await assertOrganizationWritable(organizationId);
            }
            if (priorOrgId && priorOrgId !== params.organizationId) {
                const revoked =
                    await this.tokenStore.revokeAllScopedPatsForUser(
                        priorOrgId,
                        params.userId
                    );
                for (const tokenId of revoked)
                    evictCachedUserByCredentialId(tokenId);
                this.evictUserSession.evictUserSessionEverywhere(
                    params.userId,
                    'setServiceUserOrg'
                );
            }
            if (priorOrgId !== params.organizationId) {
                const binding = {
                    version: 1 as const,
                    organizationId: params.organizationId,
                    epoch: operationId
                };
                // An unacknowledged provider write must keep credential admission closed.
                mutationStarted = true;
                await this.zitadelService.setUserMetadata(params.userId, {
                    organizationId: params.organizationId,
                    serviceUserCredentialBinding: binding
                });
                const confirmed = await this.zitadelService.getUserMetadata(
                    params.userId,
                    {required: true}
                );
                if (
                    confirmed.organizationId !== params.organizationId ||
                    confirmed.serviceUserCredentialBinding?.version !==
                        binding?.version ||
                    confirmed.serviceUserCredentialBinding?.organizationId !==
                        binding?.organizationId ||
                    confirmed.serviceUserCredentialBinding?.epoch !==
                        binding?.epoch
                ) {
                    throw RpcError.Domain('ResourceConflict', {
                        details: {reason: 'service_user_move_unconfirmed'}
                    });
                }
            }
            await endServiceUserMove(params.userId, operationId, true);
        } catch (error) {
            if (!mutationStarted) {
                try {
                    await endServiceUserMove(params.userId, operationId, false);
                } catch (settlementError) {
                    throw new AggregateError(
                        [error, settlementError],
                        'Service user move admission could not settle'
                    );
                }
            } else {
                const pending = RpcError.Domain('ResourceConflict', {
                    message:
                        'Service user organization change needs provider reconciliation before retrying',
                    details: {reason: 'service_user_move_pending'}
                });
                pending.cause = error;
                throw pending;
            }
            throw error;
        }
        this.evictUserSession.evictUserSessionEverywhere(
            params.userId,
            'setServiceUserOrg'
        );
        await invalidateAuthzTenant(params.organizationId);
        await writeServiceUserAudit({
            tenantId: params.organizationId,
            actorId: authzAuditActor(sender?.getUser()),
            operation: 'update',
            userId: params.userId,
            previousOrganizationId: priorOrgId,
            organizationId: params.organizationId
        });
        return {userId: params.userId, organizationId: params.organizationId};
    }

    async listServiceUsers(sender: Caller) {
        ensureZitadelManagement();
        const orgFilter = canCrossOrganizationBoundary(sender)
            ? undefined
            : requireOrganizationId(sender);
        const users = await this.zitadelService.listMachineUsers(orgFilter);
        const enriched = await Promise.all(
            users.map(async (u) => {
                const tokenCount = await this.countServiceUserTokens(u.userId);
                return {...u, tokenCount};
            })
        );
        return buildListResponse(enriched, enriched.length, 0, 0);
    }

    private async countServiceUserTokens(userId: string): Promise<number> {
        try {
            const tokens =
                await this.zitadelService.listPersonalAccessTokens(userId);
            return tokens.length;
        } catch (error) {
            this.logger.debug(
                'listServiceUsers: token count unavailable for %s: %s',
                userId,
                error instanceof Error ? error.message : String(error)
            );
            return 0;
        }
    }

    async createServiceUser(params: CreateServiceUserParams, sender: Caller) {
        requireString('userName', params.userName);
        requireString('name', params.name);
        ensureZitadelManagement();

        const role = normalizeOptionalRole(params.role);
        const groupIds = normalizeOptionalStringArray(
            'groupIds',
            params.groupIds
        );
        const assignments = [
            ...normalizeAssignments(params.assignments),
            ...(await roleAsAssignment(role))
        ];

        const ownerOrg = canCrossOrganizationBoundary(sender)
            ? undefined
            : requireOrganizationId(sender);

        // Validate the requested access BEFORE creating the identity — a rejected
        // grant (e.g. high-risk without a reason) must not leave an orphan user.
        const accessTenantId = resolveAccessTenantId({
            sender,
            ownerOrg,
            groupIds,
            assignments
        });
        if (accessTenantId) {
            await assertServiceUserAccessAllowed({
                tenantId: accessTenantId,
                groupIds,
                assignments,
                sender
            });
        }

        const result = await createServiceUserIdentity(
            this.zitadelService,
            params,
            ownerOrg
        );

        // Roll the identity back if provisioning throws, so a partial failure
        // leaves no orphan user. Audit is recorded after, outside the rollback.
        const finalizeInput = {
            result,
            role,
            ownerOrg,
            accessTenantId,
            groupIds,
            assignments,
            sender
        };
        const access = await this.userProvisioning.withIdentityRollback(
            result.userId,
            'createServiceUser',
            () => finalizeServiceUser(finalizeInput)
        );
        await this.recordServiceUserCreateAudit(finalizeInput);

        return {
            userId: result.userId,
            userName: result.userName,
            role: role ?? null,
            principal: serviceUserPrincipal(result.userId),
            accessPreview: {
                ...access,
                patCreation: 'separate'
            }
        };
    }

    // Audit is a side-record written after provisioning succeeds; its failure is
    // logged loudly but never rolls back the user (which is already provisioned).
    private async recordServiceUserCreateAudit(
        input: FinalizeServiceUserInput
    ): Promise<void> {
        try {
            await writeServiceUserAudit({
                tenantId: input.accessTenantId ?? null,
                actorId: authzAuditActor(input.sender.getUser()),
                operation: 'create',
                userId: input.result.userId,
                userName: input.result.userName,
                role: input.role ?? null,
                groupCount: input.groupIds.length,
                assignmentCount: input.assignments.length
            });
        } catch (err) {
            this.logger.error(
                'service-user create audit write failed for %s (user provisioned)',
                input.result.userId,
                {err}
            );
        }
    }

    // Hard-delete a tenant-owned service user.
    async deleteServiceUser(params: {userId: string}, sender: Caller) {
        requireString('userId', params.userId);
        guardNotSelf(sender, params.userId, 'delete');
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        await assertTargetOwnedByTenant(sender, params.userId, orgId);
        await assertTargetNotInstancePrincipal(sender, params.userId);
        ensureZitadelManagement();
        try {
            await this.zitadelService.deleteUser(params.userId);
        } catch (err) {
            if (!isResourceNotFound(err as RpcCallError)) throw err;
            this.logger.warn(
                'deleteServiceUser: zitadel returned 404 for %s; treating as already-deleted',
                params.userId
            );
        }
        const revokedTokenIds =
            await this.tokenStore.revokeAllScopedPatsForUser(
                orgId,
                params.userId
            );
        for (const tokenId of revokedTokenIds) {
            evictCachedUserByCredentialId(tokenId);
        }
        evictCachedUserByUserId(params.userId);
        disconnectUserSessions(params.userId, 'user-deleted');
        this.sessionNotifications.publishUserSessionSignal(
            'deleteServiceUser',
            {
                kind: 'force-disconnect',
                userId: params.userId,
                reason: 'user-deleted'
            }
        );
        await invalidateAuthzTenant(orgId);
        await writeServiceUserAudit({
            tenantId: orgId,
            actorId: authzAuditActor(sender.getUser()),
            operation: 'delete',
            userId: params.userId,
            revokedScopedPatCount: revokedTokenIds.length
        });
        return {success: true};
    }
}
