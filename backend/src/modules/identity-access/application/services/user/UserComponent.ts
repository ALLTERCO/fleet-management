import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config/tuning';
import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {appendUploadAssetToken} from '../../../../../platform/web/services/webUploadAssetTokens.service';
import {USERNAME_UPLOAD_TICKET_PARAMS_SCHEMA} from '../../../../../types/api/upload';
import {USER_DESCRIBE} from '../../../../../types/api/user';
import {createAssignmentGrant} from '../../utils/authz/admin';
import {
    canCrossOrganizationBoundary,
    canUseAuthenticatedRead,
    canUsePlatformAdmin,
    hasTenantAdminAuthorityFor,
    reportsTenantAdmin,
    resolveUiCapabilities
} from '../../utils/authz/evaluator';
import {
    accessProvenanceFromShape,
    effectiveShapeNoAccessReason,
    summarizeAccessProvenance
} from '../../utils/authz/provenance';
import {assertScopeRefsBelongToOrg} from '../../utils/authz/resources';
import {assertKnownAuthzAction} from '../authz/actionMap';
import {canReadServerHealth, mayReceiveServerLog} from '../authz/crossOrg';
import {
    buildEffectiveShape,
    simulate as resolverSimulate
} from '../authz/resolver';
import {tryGetAuthzRuntime} from '../authz/runtime';
import {
    canManageIdentityInstanceSettings,
    canManageOrganizationSettings,
    canReadIdentityInstanceSettings,
    canReadPolicies
} from '../component/authzPermissions';
import {
    adoptFlatPictureForRead,
    assertProfilePictureVisible,
    pictureUserId,
    profilePictureFileName,
    profilePictureUploadTicket,
    removeProfilePicture
} from '../ports/assetFiles.slot';
import * as AuditLogger from '../ports/auditSink.slot';
import {
    type AttachPersonaDeps,
    type AttachPersonaParams,
    attachPersonaToUser
} from './personaAttach';
import {
    createScopedPATImpl,
    listScopedPATsImpl,
    previewScopedPATImpl,
    ScopedPats
} from './scopedPats';
import {SelfIdentity} from './selfIdentity';
import {ServiceUsers} from './serviceUsers';
import {
    refreshAlexa as refreshAlexaImpl,
    refresh as refreshImpl,
    rotateToken as rotateTokenImpl,
    SessionAuth
} from './sessionAuth';
import {
    deleteSession as deleteSessionImpl,
    getAuthMethods as getAuthMethodsImpl,
    getInstanceInfo as getInstanceInfoImpl,
    listSessions as listSessionsImpl
} from './sessions';
import {assertTargetInTenant} from './tenantGate';
import {ensureZitadelManagement} from './validation';
import {ZitadelPats} from './zitadelPats';
import {ZitadelUserCrud} from './zitadelUserCrud';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {ConnectionContext} from '../../../../../platform/web/services/ws/webConnectionContext.service';
import type {AssignmentScope} from '../../../../../types/api/assignment';

function canCreateProfilePictureUploadTicket(
    sender: Caller,
    params: unknown
): boolean {
    const username = (params as {username?: unknown})?.username;
    return (
        typeof username === 'string' &&
        (canCrossOrganizationBoundary(sender) ||
            sender.getUser()?.username === username)
    );
}

const canRemoveProfilePicture = canCreateProfilePictureUploadTicket;

function canReadProfilePictureUrl(sender: Caller, params: unknown): boolean {
    const username = (params as {username?: unknown})?.username;
    return typeof username === 'string' && sender.getUser() !== undefined;
}

function canReadEffectivePermissions(sender: Caller, params: unknown): boolean {
    if (hasTenantAdminAuthorityFor(sender, 'organizations', 'read'))
        return true;
    return sender.getUserId() === (params as {userId?: string})?.userId;
}

const attachPersonaDeps: AttachPersonaDeps = {
    ensureZitadelManagement,
    assertTargetInTenant,
    assertScopeRefsBelongToOrg,
    createAssignmentGrant
};

export interface UserComponentConfig {
    allowDebugUser: boolean;
}

// Validate + return the username param (rejects path traversal + odd chars).
function validatedUsername(params: unknown): string {
    const p = validateOrThrow<{username: string}>(
        params,
        USERNAME_UPLOAD_TICKET_PARAMS_SCHEMA
    );
    if (!/^[a-zA-Z0-9@._-]+$/.test(p.username) || p.username.includes('..')) {
        throw RpcError.InvalidParams('Invalid username');
    }
    return p.username;
}

@Injectable()
export default class UserComponent extends Component<UserComponentConfig> {
    constructor(
        private readonly sessionAuth: SessionAuth,
        private readonly selfIdentity: SelfIdentity,
        private readonly zitadelUserCrud: ZitadelUserCrud,
        private readonly serviceUsers: ServiceUsers,
        private readonly zitadelPats: ZitadelPats,
        private readonly scopedPats: ScopedPats
    ) {
        super('user', {viewer_visible: true});
    }

    protected override configureMethods(): void {
        this.methods.delete('setconfig');
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return USER_DESCRIBE;
    }

    // Instance-wide debug flag — provider support only.
    @Component.Expose('SetAllowDebug')
    @Component.CheckPermissions(canUsePlatformAdmin)
    async setAllowDebug(params: {enabled: boolean}) {
        const enabled = params?.enabled;
        if (typeof enabled !== 'boolean') {
            throw RpcError.InvalidParams('enabled must be a boolean');
        }
        await this.setConfig({...this.config, allowDebugUser: enabled});
        return {allowDebugUser: this.config.allowDebugUser};
    }

    @Component.Expose('AuthenticateAlexa')
    @Component.NoPermissions
    async authenticateAlexa(
        params: {username?: unknown; endpoint?: unknown} | undefined,
        sender: Caller
    ) {
        return this.sessionAuth.authenticateAlexa(params, sender);
    }

    @Component.Expose('RefreshAlexa')
    @Component.NoPermissions
    async refreshAlexa(params: {refresh_token?: unknown} | undefined) {
        return refreshAlexaImpl(params);
    }

    @Component.Expose('Authenticate')
    @Component.NoPermissions
    async authenticate(
        params:
            | {
                  username?: unknown;
                  password?: unknown;
                  purpose?: unknown;
                  endpoint?: unknown;
              }
            | undefined
    ) {
        return this.sessionAuth.authenticate(params);
    }

    @Component.Expose('RotateToken')
    @Component.NoPermissions
    async rotateToken(
        params: {access_token?: unknown} | undefined,
        _sender: Caller,
        ctx?: ConnectionContext
    ) {
        return rotateTokenImpl(params, ctx);
    }

    @Component.Expose('Refresh')
    @Component.NoPermissions
    async refresh(params: {refresh_token?: unknown} | undefined) {
        return refreshImpl(params);
    }

    // Legacy User.Create / Update / Delete / List / Find removed —
    // they operated on a pre-Zitadel local pg user table that no longer
    // backs authentication. Self-service password change now goes
    // through the Zitadel self-service flow. ZitadelUser RPCs handle
    // admin-side user management.

    @Component.NoAudit
    @Component.Expose('GetMe')
    @Component.CheckPermissions(canUseAuthenticatedRead)
    async getMe(_params: any, sender: Caller) {
        const uiCapabilities = resolveUiCapabilities(sender);
        return {
            roles: sender.getRoles(),
            group: sender.getGroup(),
            canWrite: sender.canWrite(),
            isAdmin: reportsTenantAdmin(sender),
            isPlatformAdmin: canUsePlatformAdmin(sender),
            canReadIdentityInstanceSettings:
                canReadIdentityInstanceSettings(sender),
            canManageIdentityInstanceSettings:
                canManageIdentityInstanceSettings(sender),
            isViewer: sender.isViewer(),
            effectiveShape: sender.getEffectiveShape(),
            uiCapabilities,
            canViewServerLogs: mayReceiveServerLog(sender),
            canViewServerHealth: canReadServerHealth(sender),
            ...(await this.selfIdentity.buildSelfIdentity(sender))
        };
    }

    @Component.NoAudit
    @Component.Expose('ProfilePicture.CreateUploadTicket')
    @Component.CheckPermissions(canCreateProfilePictureUploadTicket)
    async profilePictureCreateUploadTicket(params: unknown, sender: Caller) {
        const username = validatedUsername(params);
        return profilePictureUploadTicket(sender, username);
    }

    @Component.NoAudit
    @Component.Expose('ProfilePicture.GetUrl')
    @Component.CheckPermissions(canReadProfilePictureUrl)
    async profilePictureGetUrl(params: unknown, sender: Caller) {
        const username = validatedUsername(params);
        const userId = await pictureUserId(sender, username);
        await assertProfilePictureVisible(sender, userId);
        await adoptFlatPictureForRead(userId, username);
        return {
            url: `/uploads/profilePics/${appendUploadAssetToken(
                'profilePic',
                profilePictureFileName(userId),
                tuning.upload.assetUrlTtlSec
            )}`
        };
    }

    @Component.Expose('ProfilePicture.Remove')
    @Component.CheckPermissions(canRemoveProfilePicture)
    async profilePictureRemove(params: unknown, sender: Caller) {
        const username = validatedUsername(params);
        const userId = await pictureUserId(sender, username);
        await removeProfilePicture(userId);
        return {removed: true};
    }

    // ========================================================================
    // ZITADEL USER MANAGEMENT
    // ========================================================================

    @Component.Expose('ZitadelAvailable')
    @Component.CheckPermissions(canUseAuthenticatedRead)
    async zitadelAvailable() {
        return this.zitadelUserCrud.zitadelAvailable();
    }

    @Component.Expose('ListZitadelUsers')
    @Component.CheckPermissions(canReadPolicies)
    async listZitadelUsers(_params: unknown, sender: Caller) {
        return this.zitadelUserCrud.listZitadelUsers(sender);
    }

    @Component.NoAudit
    @Component.Expose('GetEffectivePermissionsV2')
    @Component.CheckPermissions(canReadEffectivePermissions)
    async getEffectivePermissionsV2(
        {userId}: {userId: string},
        sender: Caller
    ) {
        if (!userId) throw RpcError.InvalidParams('userId required');
        const tenantId = sender.getOrganizationId();
        if (!tenantId) throw RpcError.InvalidParams('tenant context missing');
        const rt = tryGetAuthzRuntime();
        if (!rt) throw RpcError.InvalidParams('authz runtime not initialised');
        await this.#assertTargetTenantAuditedOnDeny(sender, userId, tenantId);
        const builtInRoles = this.#resolveBuiltInRoles(sender, userId);
        const shape = await buildEffectiveShape(
            {db: rt.db},
            userId,
            tenantId,
            builtInRoles
        );
        const provenance = summarizeAccessProvenance(
            builtInRoles,
            accessProvenanceFromShape(shape)
        );
        return {
            userId,
            tenantId,
            shape,
            provenance,
            hasCredentialBoundary:
                userId === sender.getUserId() && sender.hasCredentialBoundary(),
            noAccessReason: effectiveShapeNoAccessReason(shape)
        };
    }

    // @NoAudit caller — log cross-tenant denial explicitly so the audit trail
    // does not lose this rejection.
    async #assertTargetTenantAuditedOnDeny(
        sender: Caller,
        userId: string,
        tenantId: string
    ): Promise<void> {
        try {
            await assertTargetInTenant(sender, userId, tenantId);
        } catch (err) {
            AuditLogger.logRpc({
                username: sender.getUser()?.username,
                actorUserId: sender.getUserId(),
                method: 'User.GetEffectivePermissionsV2.CrossTenantDenied',
                params: {userId},
                success: false,
                errorMessage: err instanceof Error ? err.message : String(err),
                organizationId: tenantId,
                ipAddress: sender.getSourceIp()
            });
            throw err;
        }
    }

    // Only a dev-mode caller has identity-source roles; a Zitadel role carries none.
    #resolveBuiltInRoles(sender: Caller, userId: string): string[] {
        if (userId !== sender.getUserId()) return [];
        return sender.getRoles().filter((role) => role !== 'none');
    }

    @Component.NoAudit
    @Component.Expose('SimulateV2')
    @Component.CheckPermissions(canReadPolicies)
    async simulateV2(
        params: {
            userId: string;
            action: string;
            resourceType: string;
            resourceId?: string | number;
            context?: {
                mfaPresent?: boolean;
                sourceIp?: string;
                now?: number;
            };
        },
        sender: Caller
    ) {
        if (!params?.userId || !params.action || !params.resourceType) {
            throw RpcError.InvalidParams(
                'userId, action, resourceType required'
            );
        }
        // An unrecognised action matches wildcard grants and lies "allowed".
        try {
            assertKnownAuthzAction(params.action);
        } catch (err) {
            throw RpcError.InvalidParams(
                err instanceof Error ? err.message : String(err)
            );
        }
        const tenantId = sender.getOrganizationId();
        if (!tenantId) throw RpcError.InvalidParams('tenant context missing');
        // Target must be in the sender's tenant — otherwise simulate would
        // leak cross-tenant role and effective-shape info via the result.
        // @NoAudit method — log cross-tenant rejection explicitly.
        try {
            await assertTargetInTenant(sender, params.userId, tenantId);
        } catch (err) {
            AuditLogger.logRpc({
                username: sender.getUser()?.username,
                actorUserId: sender.getUserId(),
                method: 'User.SimulateV2.CrossTenantDenied',
                params: {userId: params.userId, action: params.action},
                success: false,
                errorMessage: err instanceof Error ? err.message : String(err),
                organizationId: tenantId,
                ipAddress: sender.getSourceIp()
            });
            throw err;
        }
        const builtInRoles = this.#resolveBuiltInRoles(sender, params.userId);
        const rt = tryGetAuthzRuntime();
        if (!rt) throw RpcError.InvalidParams('authz runtime not initialised');
        return await resolverSimulate(
            {cache: rt.cache, db: rt.db, l1: rt.l1},
            {
                userId: params.userId,
                tenantId,
                builtInRoles,
                action: params.action,
                resource: {
                    type: params.resourceType,
                    id: params.resourceId ?? '*'
                },
                context: params.context
            }
        );
    }

    @Component.Expose('AttachCustomPersona')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async attachCustomPersona(rawParams: AttachPersonaParams, sender: Caller) {
        return attachPersonaToUser(rawParams, sender, attachPersonaDeps);
    }

    @Component.Expose('CreateZitadelUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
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
        sender: Caller
    ) {
        return this.zitadelUserCrud.createZitadelUser(params, sender);
    }

    @Component.Expose('UpdateZitadelUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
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
        return this.zitadelUserCrud.updateZitadelUser(params, sender);
    }

    @Component.Expose('SendPasswordReset')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async sendPasswordReset(params: {userId: string}, sender: Caller) {
        return this.zitadelUserCrud.sendPasswordReset(params, sender);
    }

    @Component.Expose('DeactivateUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async deactivateZitadelUser(params: {userId: string}, sender: Caller) {
        return this.zitadelUserCrud.deactivateZitadelUser(params, sender);
    }

    @Component.Expose('ReactivateUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async reactivateZitadelUser(params: {userId: string}, sender: Caller) {
        return this.zitadelUserCrud.reactivateZitadelUser(params, sender);
    }

    // Hard delete follows the same tenant management authority as deactivate.
    // the impl layer prevents cross-org deletes.
    @Component.Expose('DeleteZitadelUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async deleteZitadelUser(params: {userId: string}, sender: Caller) {
        return this.zitadelUserCrud.deleteZitadelUser(params, sender);
    }

    // ── Service Users (impl in ./serviceUsers) ───────────────────────

    @Component.Expose('ListServiceUsers')
    @Component.CheckPermissions(canReadPolicies)
    async listServiceUsers(_params: unknown, sender: Caller) {
        return this.serviceUsers.listServiceUsers(sender);
    }

    @Component.Expose('CreateServiceUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async createServiceUser(
        params: {
            userName: string;
            name: string;
            description?: unknown;
            role?: unknown;
            groupIds?: unknown;
            assignments?: unknown;
        },
        sender: Caller
    ) {
        return this.serviceUsers.createServiceUser(params, sender);
    }

    @Component.Expose('SetServiceUserOrg')
    @Component.CheckPermissions(canCrossOrganizationBoundary)
    async setServiceUserOrg(
        params: {
            userId: string;
            organizationId: string;
        },
        sender: Caller
    ) {
        return this.serviceUsers.setServiceUserOrg(params, sender);
    }

    @Component.Expose('DeleteServiceUser')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async deleteServiceUser(params: {userId: string}, sender: Caller) {
        return this.serviceUsers.deleteServiceUser(params, sender);
    }

    // ── Zitadel PATs (impl in ./zitadelPats) ─────────────────────────

    @Component.Expose('CreatePAT')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async createPAT(
        params: {userId: string; expirationDays?: number; name?: string},
        sender: Caller
    ) {
        return this.zitadelPats.createPat(params, sender);
    }

    @Component.Expose('ListPATs')
    @Component.CheckPermissions(canReadPolicies)
    async listPATs(params: {userId: string}, sender: Caller) {
        return this.zitadelPats.listPats(params, sender);
    }

    @Component.Expose('RevokePAT')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async revokePAT(params: {userId: string; tokenId: string}, sender: Caller) {
        return this.zitadelPats.revokePat(params, sender);
    }

    @Component.Expose('CreateScopedPAT')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async createScopedPAT(
        params: {
            userId: string;
            boundaryScope: AssignmentScope;
            purpose: string;
            audience?: string[];
            expirationDays?: number;
        },
        sender: Caller
    ) {
        return createScopedPATImpl(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('ListScopedPATs')
    @Component.CheckPermissions(canReadPolicies)
    async listScopedPATs(params: {userId?: string}, sender: Caller) {
        return listScopedPATsImpl(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('PreviewScopedPAT')
    @Component.CheckPermissions(canReadPolicies)
    async previewScopedPAT(
        params: {
            userId: string;
            boundaryScope: AssignmentScope;
        },
        sender: Caller
    ) {
        return previewScopedPATImpl(params, sender);
    }

    @Component.Expose('RevokeScopedPAT')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async revokeScopedPAT(params: {tokenId: string}, sender: Caller) {
        return this.scopedPats.revokeScopedPATImpl(params, sender);
    }

    @Component.Expose('RevokeAllUserPATs')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async revokeAllUserPATs(params: {userId: string}, sender: Caller) {
        return this.scopedPats.revokeAllUserPATsImpl(params, sender);
    }

    @Component.Expose('RotateScopedPAT')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async rotateScopedPAT(
        params: {tokenId: string; expirationDays?: number},
        sender: Caller
    ) {
        return this.scopedPats.rotateScopedPATImpl(params, sender);
    }

    @Component.Expose('RotatePAT')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async rotatePAT(
        params: {
            userId: string;
            tokenId: string;
            expirationDays?: number;
            graceMs?: number;
        },
        sender: Caller
    ) {
        return this.zitadelPats.rotatePat(params, sender);
    }

    @Component.Expose('BulkRotatePATs')
    @Component.CheckPermissions(canManageOrganizationSettings)
    async bulkRotatePATs(
        params: {userId: string; expirationDays?: number; graceMs?: number},
        sender: Caller
    ) {
        return this.zitadelPats.bulkRotatePats(params, sender);
    }

    // Returns global instance custom/trusted domains.
    @Component.NoAudit
    @Component.Expose('GetInstanceInfo')
    @Component.CheckPermissions(canCrossOrganizationBoundary)
    async getInstanceInfo() {
        return getInstanceInfoImpl();
    }

    @Component.NoAudit
    @Component.Expose('ListSessions')
    @Component.CheckPermissions(canReadPolicies)
    async listSessions(params: {userId?: string}, sender: Caller) {
        return listSessionsImpl(params, sender);
    }

    // Global provider support only — see sessions.ts header for off-board path.
    @Component.Expose('DeleteSession')
    @Component.CheckPermissions(canCrossOrganizationBoundary)
    async deleteSession(params: {sessionId: string}, sender: Caller) {
        return deleteSessionImpl(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('GetAuthMethods')
    @Component.CheckPermissions(canReadPolicies)
    async getUserAuthMethods(params: {userId: string}, sender: Caller) {
        return getAuthMethodsImpl(params, sender);
    }

    protected override checkConfigKey(key: string, value: any): boolean {
        switch (key) {
            case 'allowDebugUser':
                return typeof value === 'boolean';
            default:
                return false;
        }
    }

    protected override applyConfigKey(key: string, value: any) {
        switch (key) {
            case 'allowDebugUser': {
                const allowed = Boolean(value);
                this.config.allowDebugUser = allowed;
                break;
            }
        }
    }

    protected override getDefaultConfig() {
        return {
            allowDebugUser: false
        } satisfies UserComponentConfig;
    }

    override getConfig(_params?: any) {
        return Object.assign({}, {allowDebugUser: this.config.allowDebugUser});
    }
}
