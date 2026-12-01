// Zitadel human-user CRUD: list / create / update / password reset /
// (de)activate / delete. All mutating ops gate on
// assertTargetOwnedByTenant — only the user's home-org admin can mutate
// them in Zitadel, so a persona granted cross-org doesn't expose the
// foreign user to the granting org's admin.

import {Injectable} from '@nestjs/common';

import * as store from '../../../../../platform/database/PostgresProvider';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {
    isResourceNotFound,
    type RpcCallError
} from '../../../../../types/api/errors';
import {
    assertAssignmentGrantAllowed,
    createAssignmentGrant
} from '../../utils/authz/admin';
import {
    authzAuditActor,
    readyAuthzAuditWriter,
    type UserLifecycleAuditInput
} from '../../utils/authz/audit';
import {canCrossOrganizationBoundary} from '../../utils/authz/evaluator';
import {assertScopeRefsBelongToOrg} from '../../utils/authz/resources';
import {
    isExplicitScope,
    SCOPE_NOT_EXPLICIT_MESSAGE
} from '../../utils/authz/scopeGuard';
import {disconnectUserSessions} from '../authz/invalidation';
import {invalidateAuthzTenant} from '../authz/runtime';
import {
    defaultTenantAdminGuardDeps,
    type TenantAdminGuardDeps
} from '../authz/tenantAdminGuard';
import * as accessEvents from '../ports/accessEvents.slot';
import {ZitadelService} from '../zitadel/ZitadelService';
import {evictCachedUserByCredentialId, evictCachedUserByUserId} from './cache';
import {SessionNotifications} from './sessionNotifications';
import {
    assertTargetNotInstancePrincipal,
    assertTargetOwnedByTenant
} from './tenantGate';
import {TokenStore} from './tokenStore';
import {resolveCreatePersona, UserProvisioning} from './userProvisioning';
import {ensureZitadelManagement, requireString} from './validation';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {AssignmentScope} from '../../../../../types/api/assignment';

// The create RPC has no reason field, and a high-risk grant needs one.
const CREATE_GRANT_METADATA = {reason: 'granted at user creation'} as const;

interface UserLifecycleDeps extends TenantAdminGuardDeps {
    deactivateUser(userId: string): Promise<void>;
    reactivateUser(userId: string): Promise<void>;
    deleteUser(userId: string): Promise<void>;
    revokeAllScopedPatsForUser(
        tenantId: string,
        userId: string
    ): Promise<string[]>;
    evictCachedUserByCredentialId(credentialId: string): number;
    evictCachedUserByUserId(userId: string): number;
    writeUserLifecycleEvent(input: UserLifecycleAuditInput): Promise<void>;
    claimTenantAdminRemoval(
        target: {tenantId: string; userId: string},
        activeAdminIds: string[]
    ): Promise<boolean>;
    releaseTenantAdminRemoval(tenantId: string, userId: string): Promise<void>;
}

const defaultUserLifecycleDeps = (
    zitadelService: ZitadelService
): Omit<UserLifecycleDeps, 'revokeAllScopedPatsForUser'> => ({
    deactivateUser: (userId) => zitadelService.deactivateUser(userId),
    reactivateUser: (userId) => zitadelService.reactivateUser(userId),
    deleteUser: (userId) => zitadelService.deleteUser(userId),
    evictCachedUserByCredentialId,
    evictCachedUserByUserId,
    writeUserLifecycleEvent: (input) =>
        readyAuthzAuditWriter().writeUserLifecycleEvent(input),
    ...defaultTenantAdminGuardDeps,
    async claimTenantAdminRemoval({tenantId, userId}, activeAdminIds) {
        const result = await store.callMethod(
            'organization.fn_tenant_admin_removal_claim',
            {
                p_tenant_id: tenantId,
                p_user_id: userId,
                p_active_user_ids: activeAdminIds
            }
        );
        const rows = (result?.rows ?? []) as Array<{
            fn_tenant_admin_removal_claim: boolean;
        }>;
        return rows[0]?.fn_tenant_admin_removal_claim === true;
    },
    async releaseTenantAdminRemoval(tenantId, userId) {
        await store.callMethod('organization.fn_tenant_admin_removal_release', {
            p_tenant_id: tenantId,
            p_user_id: userId
        });
    }
});

// One other admin who can still sign in is enough; the rest are not asked.
// An admin deactivated in the Zitadel console has no claim, so only the live
// state decides. A failed check throws, which refuses the removal.
async function findActiveOtherAdmin(
    target: {tenantId: string; userId: string},
    deps: UserLifecycleDeps
): Promise<string[]> {
    const admins = await deps.listTenantAdminUserIds(target.tenantId);
    if (!admins.includes(target.userId)) return [];
    for (const adminId of admins) {
        if (adminId === target.userId) continue;
        if (await deps.userAccountActive(adminId)) return [adminId];
    }
    return [];
}

async function requireOwnedByTenant(
    sender: Caller,
    userId: string
): Promise<string> {
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    await assertTargetOwnedByTenant(sender, userId, orgId);
    await assertTargetNotInstancePrincipal(sender, userId);
    return orgId;
}

// Refuse self-destructive ops so an admin can't lock themselves out.
export function guardNotSelf(
    sender: Caller,
    targetUserId: string,
    action: string
): void {
    if (sender.getUser()?.userId === targetUserId) {
        throw RpcError.InvalidParams(`cannot ${action} your own account`);
    }
}

async function withAssignedPersonas<T extends {userId: string}>(
    users: T[],
    organizationId?: string
): Promise<Array<T & {roles: string[]}>> {
    if (users.length === 0) return [];
    const result = await store.callMethod(
        'organization.fn_user_assigned_persona_keys',
        {
            p_tenant_id: organizationId ?? null,
            p_user_ids: users.map((user) => user.userId)
        }
    );
    const byUser = new Map<string, string[]>();
    for (const row of (result?.rows ?? []) as Array<{
        user_id: string;
        persona_key: string;
    }>) {
        byUser.set(row.user_id, [
            ...(byUser.get(row.user_id) ?? []),
            row.persona_key
        ]);
    }
    return users.map((user) => ({
        ...user,
        roles: byUser.get(user.userId) ?? []
    }));
}

// Collaborators are injected for the same reason UserLifecycleDeps is: they
// are module-level functions, and the create path's guarantees (nothing
// provisioned on refusal, nothing orphaned on failure) are only testable if a
// test can make each step fail.
interface CreateZitadelUserDeps {
    resolveCreatePersona: typeof resolveCreatePersona;
    assertAssignmentGrantAllowed: typeof assertAssignmentGrantAllowed;
    assertScopeRefsBelongToOrg: typeof assertScopeRefsBelongToOrg;
    createAssignmentGrant: typeof createAssignmentGrant;
}

const defaultCreateZitadelUserDeps: CreateZitadelUserDeps = {
    resolveCreatePersona,
    assertAssignmentGrantAllowed,
    assertScopeRefsBelongToOrg,
    createAssignmentGrant
};

async function revokeScopedPatAccessForUser(
    input: {
        orgId: string;
        userId: string;
    },
    deps: UserLifecycleDeps
): Promise<string[]> {
    const tokenIds = await deps.revokeAllScopedPatsForUser(
        input.orgId,
        input.userId
    );
    for (const tokenId of tokenIds) {
        deps.evictCachedUserByCredentialId(tokenId);
    }
    return tokenIds;
}

async function writeUserLifecycleAudit(
    input: {
        orgId: string | null;
        actorId: string;
        operation: 'update' | 'delete';
        userId: string;
        lifecycleOperation?: string;
        revokedScopedPatCount?: number;
    },
    deps: UserLifecycleDeps
): Promise<void> {
    await deps.writeUserLifecycleEvent({
        tenantId: input.orgId,
        actorId: input.actorId,
        operation: input.operation,
        userId: input.userId,
        principalKind: 'human_user',
        lifecycleOperation: input.lifecycleOperation,
        revokedScopedPatCount: input.revokedScopedPatCount
    });
}

/** What ZitadelUserCrud offers its takers. */
export interface ZitadelUserCrudContract
    extends Pick<
        ZitadelUserCrud,
        | 'createZitadelUser'
        | 'zitadelAvailable'
        | 'listZitadelUsers'
        | 'sendPasswordReset'
        | 'updateZitadelUser'
        | 'reactivateZitadelUser'
        | 'deactivateZitadelUser'
        | 'deleteZitadelUser'
    > {}

@Injectable()
export class ZitadelUserCrud implements ZitadelUserCrudContract {
    private readonly logger = getLogger('user-crud');

    public constructor(
        private readonly sessionNotifications: SessionNotifications,
        private readonly userProvisioning: UserProvisioning,
        private readonly tokenStore: TokenStore,
        private readonly zitadelService: ZitadelService
    ) {}

    zitadelAvailable() {
        return {available: this.zitadelService.isManagementApiAvailable()};
    }

    async listZitadelUsers(sender: Caller) {
        // Read-only — no Zitadel gate. zitadelService.listUsers() returns
        // [DEV_ADMIN_USER] in DEV_MODE when Zitadel isn't running, so the share
        // modal and the seed's persona-assignment lookup keep working without
        // a Zitadel container.
        const isGlobalSuper = canCrossOrganizationBoundary(sender);
        const orgId = sender.getOrganizationId();
        if (!isGlobalSuper && !orgId) throw RpcError.Unauthorized();
        const users = await this.zitadelService.listUsers(
            isGlobalSuper ? undefined : orgId
        );
        const enriched = await withAssignedPersonas(
            users,
            isGlobalSuper ? undefined : orgId
        );
        return buildListResponse(enriched, enriched.length, 0, 0);
    }

    // The access column shows what gives rights: the personas of each user's live
    // Fleet assignments. A Zitadel role carries none (rights-from-fleet-assignments-only).

    async sendPasswordReset(params: {userId: string}, sender: Caller) {
        requireString('userId', params.userId);
        await requireOwnedByTenant(sender, params.userId);
        ensureZitadelManagement();
        await this.zitadelService.sendPasswordResetEmail(params.userId);
        return {success: true};
    }

    private defaultLifecycleDeps(): UserLifecycleDeps {
        return {
            ...defaultUserLifecycleDeps(this.zitadelService),
            revokeAllScopedPatsForUser: (tenantId, userId) =>
                this.tokenStore.revokeAllScopedPatsForUser(tenantId, userId)
        };
    }

    async createZitadelUser(
        params: {
            email: string;
            userName: string;
            firstName: string;
            lastName: string;
            displayName?: string;
            password?: string;
            passwordChangeRequired?: boolean;
            personaId: string;
            scope?: AssignmentScope;
        },
        sender: Caller,
        deps: CreateZitadelUserDeps = defaultCreateZitadelUserDeps
    ) {
        ensureZitadelManagement();
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const {personaId, scope, ...humanParams} = params;
        const persona = await deps.resolveCreatePersona(personaId, orgId);
        const assignmentScope = scope ?? {all: true};
        // Everything that can refuse the request runs before the user exists —
        // a refusal after creation would leave an account the caller was told
        // it never got.
        if (!isExplicitScope(assignmentScope)) {
            throw RpcError.InvalidParams(SCOPE_NOT_EXPLICIT_MESSAGE);
        }
        await deps.assertAssignmentGrantAllowed(
            {
                tenantId: orgId,
                grantor: sender,
                subjectType: 'user',
                subjectIsServiceUser: false,
                personaId,
                scope: assignmentScope,
                metadata: CREATE_GRANT_METADATA
            },
            persona
        );
        await deps.assertScopeRefsBelongToOrg({
            orgId,
            scope: assignmentScope
        });
        // New users land in the sender's tenant org so resourceOwner matches
        // what the tenant gate expects — no cross-tenant bounce for the admin
        // granting roles after.
        const created = await this.zitadelService.createHumanUser({
            ...humanParams,
            tenantId: orgId
        });
        // Anything that fails after the identity exists must undo it, or the
        // caller is told the create failed while an unusable account survives.
        await this.userProvisioning.withIdentityRollback(
            created.userId,
            'createZitadelUser',
            async () => {
                // The assignment carries the rights; no Zitadel role is needed to sign in.
                await deps.createAssignmentGrant({
                    tenantId: orgId,
                    actorId: authzAuditActor(sender.getUser()),
                    grantor: sender,
                    subjectType: 'user',
                    subjectId: created.userId,
                    personaId,
                    scope: assignmentScope,
                    metadata: CREATE_GRANT_METADATA
                });
            }
        );
        accessEvents.emitUserCreated(created.userId, orgId);
        return created;
    }

    async updateZitadelUser(
        params: {
            userId: string;
            firstName?: string;
            lastName?: string;
            displayName?: string;
            email?: string;
        },
        sender: Caller
    ) {
        requireString('userId', params.userId);
        const {userId, firstName, lastName, displayName, email} = params;
        if (email !== undefined) {
            // Self-email change must go through Zitadel's self-service flow,
            // not the admin RPC — otherwise an admin could pivot their own
            // recovery channel to an address they no longer control.
            guardNotSelf(sender, userId, 'change the email of');
        }
        const orgId = await requireOwnedByTenant(sender, userId);
        ensureZitadelManagement();
        if (firstName !== undefined && lastName !== undefined) {
            await this.zitadelService.updateHumanProfile(userId, {
                firstName,
                lastName,
                displayName
            });
        }
        if (email !== undefined) {
            // isVerified defaults to false — Zitadel sends a verification mail;
            // the change does not take effect until the new address is proven.
            await this.zitadelService.updateHumanEmail(userId, email);
        }
        accessEvents.emitUserUpdated(userId, orgId);
        return {success: true};
    }

    async reactivateZitadelUser(
        params: {userId: string},
        sender: Caller,
        deps: UserLifecycleDeps = this.defaultLifecycleDeps()
    ) {
        requireString('userId', params.userId);
        const orgId = await requireOwnedByTenant(sender, params.userId);
        ensureZitadelManagement();
        await deps.reactivateUser(params.userId);
        await deps.releaseTenantAdminRemoval(orgId, params.userId);
        // No live WS to refresh — deactivate hard-closed it. Clear the cached
        // "disabled" user_t and notify peers so a fresh login lands clean.
        deps.evictCachedUserByUserId(params.userId);
        this.sessionNotifications.publishUserSessionSignal(
            'reactivateZitadelUser',
            {
                kind: 'auth-changed',
                userId: params.userId
            }
        );
        await invalidateAuthzTenant(orgId);
        await writeUserLifecycleAudit(
            {
                orgId,
                actorId: authzAuditActor(sender.getUser()),
                operation: 'update',
                userId: params.userId,
                lifecycleOperation: 'reactivate'
            },
            deps
        );
        accessEvents.emitUserUpdated(params.userId, orgId);
        return {success: true};
    }

    // The check and the claim are one locked database step, so two parallel
    // removals cannot both pass; a failed identity call gives the claim back.
    // Best effort: Zitadel's console can still deactivate the person directly.
    private async removeUnlessLastTenantAdmin(
        target: {tenantId: string; userId: string},
        deps: UserLifecycleDeps,
        remove: () => Promise<void>
    ): Promise<void> {
        const {tenantId, userId} = target;
        const activeAdmins = await findActiveOtherAdmin(target, deps);
        if (!(await deps.claimTenantAdminRemoval(target, activeAdmins))) {
            throw RpcError.Domain('AssignmentLastTenantAdmin');
        }
        try {
            await remove();
        } catch (err) {
            await deps
                .releaseTenantAdminRemoval(tenantId, userId)
                .catch((releaseErr) =>
                    this.logger.error(
                        'admin removal claim not released user=%s',
                        userId,
                        {err: releaseErr}
                    )
                );
            throw err;
        }
    }

    async deactivateZitadelUser(
        params: {userId: string},
        sender: Caller,
        deps: UserLifecycleDeps = this.defaultLifecycleDeps()
    ) {
        requireString('userId', params.userId);
        guardNotSelf(sender, params.userId, 'deactivate');
        const orgId = await requireOwnedByTenant(sender, params.userId);
        ensureZitadelManagement();
        await this.removeUnlessLastTenantAdmin(
            {tenantId: orgId, userId: params.userId},
            deps,
            () => deps.deactivateUser(params.userId)
        );
        const revokedTokenIds = await revokeScopedPatAccessForUser(
            {
                orgId,
                userId: params.userId
            },
            deps
        );
        // Deactivated = no access. Drop the cached user_t and hard-close any
        // open WebSocket so the disabled user can't keep operating on a stale
        // sender between Zitadel deactivate and the next token introspection.
        deps.evictCachedUserByUserId(params.userId);
        disconnectUserSessions(params.userId, 'user-deactivated');
        this.sessionNotifications.publishUserSessionSignal(
            'deactivateZitadelUser',
            {
                kind: 'force-disconnect',
                userId: params.userId,
                reason: 'user-deactivated'
            }
        );
        await invalidateAuthzTenant(orgId);
        await writeUserLifecycleAudit(
            {
                orgId,
                actorId: authzAuditActor(sender.getUser()),
                operation: 'update',
                userId: params.userId,
                lifecycleOperation: 'deactivate',
                revokedScopedPatCount: revokedTokenIds.length
            },
            deps
        );
        accessEvents.emitUserUpdated(params.userId, orgId);
        return {success: true};
    }

    // Hard-delete: irreversible. Caller must be admin (gated at RPC layer).
    // Owned-by-tenant gate plus self-guard — a tenant admin can only delete
    // users whose home org is their own, and never themselves.
    async deleteZitadelUser(
        params: {userId: string},
        sender: Caller,
        deps: UserLifecycleDeps = this.defaultLifecycleDeps()
    ) {
        requireString('userId', params.userId);
        guardNotSelf(sender, params.userId, 'delete');
        const orgId = await requireOwnedByTenant(sender, params.userId);
        ensureZitadelManagement();
        await this.removeUnlessLastTenantAdmin(
            {tenantId: orgId, userId: params.userId},
            deps,
            async () => {
                try {
                    await deps.deleteUser(params.userId);
                } catch (err) {
                    // 404 means the Zitadel record is already gone — still scrub FM
                    // state so caller doesn't see a stuck-half-deleted user.
                    if (!isResourceNotFound(err as RpcCallError)) throw err;
                    this.logger.warn(
                        'deleteZitadelUser: zitadel returned 404 for %s; treating as already-deleted',
                        params.userId
                    );
                }
            }
        );
        // Revoke FM-side state AFTER Zitadel confirms the user is gone; doing
        // it earlier would leave PATs permanently revoked if the Zitadel call
        // failed mid-flight.
        const revokedTokenIds = await revokeScopedPatAccessForUser(
            {
                orgId,
                userId: params.userId
            },
            deps
        );
        deps.evictCachedUserByUserId(params.userId);
        disconnectUserSessions(params.userId, 'user-deleted');
        this.sessionNotifications.publishUserSessionSignal(
            'deleteZitadelUser',
            {
                kind: 'force-disconnect',
                userId: params.userId,
                reason: 'user-deleted'
            }
        );
        await invalidateAuthzTenant(orgId);
        await writeUserLifecycleAudit(
            {
                orgId,
                actorId: authzAuditActor(sender.getUser()),
                operation: 'delete',
                userId: params.userId,
                revokedScopedPatCount: revokedTokenIds.length
            },
            deps
        );
        accessEvents.emitUserDeleted(params.userId, orgId);
        return {success: true};
    }
}
