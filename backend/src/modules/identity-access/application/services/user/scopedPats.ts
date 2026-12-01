// FM-issued scoped PATs: boundary persisted in fm_scoped_pats, JWT signed
// with JWT_SECRET, gate looks up boundary by tokenId on every request.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import * as Observability from '../../../../../platform/observability/Observability';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {isSaasMode} from '../../../../../platform/shared/saasMode';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {DAY_MS} from '../../../../../platform/shared/utils/timeUnits';
import {assertGrantorCanManageCredential} from '../../utils/authz/admin';
import {authzAuditActor} from '../../utils/authz/audit';
import {
    isExplicitScope,
    SCOPE_NOT_EXPLICIT_MESSAGE
} from '../../utils/authz/scopeGuard';
import {identityDirectory} from '../../utils/identity';
import {isKnownActionPattern} from '../authz/actionMap';
import {refreshUserSessions} from '../authz/invalidation';
import {buildEffectiveShape} from '../authz/resolver';
import {tryGetAuthzRuntime} from '../authz/runtime';
import {evictCachedUserByCredentialId} from './cache';
import {writeCredentialAudit} from './credentialAudit';
import {previewScopedPatAccess} from './scopedPatPreview';
import {
    captureServiceUserBinding,
    tokenFenceGeneration
} from './serviceUserTokenFence';
import {SessionNotifications} from './sessionNotifications';
import {getCurrentKid, ScopedTokenSigner} from './signers';
import {
    assertTargetInTenant,
    assertTargetIsSelfOrServiceUser,
    assertTargetNotInstancePrincipal
} from './tenantGate';
import {
    createScopedPat,
    getScopedPatByTenantAndId,
    listScopedPatsByTenant,
    listScopedPatsByUser,
    revokeScopedPat,
    rotateScopedPatTx,
    TokenStore
} from './tokenStore';
import {ensureZitadelManagement, requireString} from './validation';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {AssignmentScope} from '../../../../../types/api/assignment';

function expirationFromDays(days?: number): Date {
    const span =
        typeof days === 'number' && days > 0
            ? days
            : envInt('ZITADEL_PAT_DEFAULT_EXPIRATION_DAYS', 365, 1);
    return new Date(Date.now() + span * DAY_MS);
}

function requireSenderOrg(sender: Caller): string {
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    return orgId;
}

function validateBoundaryActions(scope: AssignmentScope): void {
    const actions = (scope as {actions?: string[]}).actions;
    if (actions === undefined) return;
    if (actions.length === 0) {
        throw RpcError.InvalidParams(
            'boundaryScope.actions: [] makes the PAT unusable'
        );
    }
    for (const pat of actions) {
        if (!isKnownActionPattern(pat)) {
            throw RpcError.InvalidParams(
                `boundaryScope.actions: unknown pattern "${pat}"`
            );
        }
    }
}

export async function createScopedPATImpl(
    params: {
        userId: string;
        boundaryScope: AssignmentScope;
        purpose: string;
        audience?: string[];
        expirationDays?: number;
    },
    sender: Caller
) {
    assertGrantorCanManageCredential({
        grantor: sender,
        credentialKind: 'fm_scoped_pat',
        operation: 'create'
    });
    const orgId = requireSenderOrg(sender);
    requireString('userId', params.userId);
    // ensureZitadelManagement closes the DEV-mode fail-open path where
    // userBelongsToTenant returns true unconditionally.
    ensureZitadelManagement();
    const fenceGeneration = await tokenFenceGeneration(params.userId);
    const kind = await identityDirectory.getUserKind(params.userId);
    const serviceUserBinding = await captureServiceUserBinding(
        params.userId,
        orgId,
        kind
    );
    await assertTargetInTenant(sender, params.userId, orgId);
    await assertTargetNotInstancePrincipal(sender, params.userId, kind);
    await assertTargetIsSelfOrServiceUser(sender, params.userId, kind);
    if (!isExplicitScope(params.boundaryScope)) {
        throw RpcError.InvalidParams(SCOPE_NOT_EXPLICIT_MESSAGE);
    }
    validateBoundaryActions(params.boundaryScope);
    const expiresAt = expirationFromDays(params.expirationDays);

    const {tokenId} = await createScopedPat({
        fenceGeneration,
        serviceUserBinding,
        tenantId: orgId,
        userId: params.userId,
        boundaryScope: params.boundaryScope,
        audience: params.audience,
        purpose: params.purpose,
        expiresAt,
        createdBy: sender.getUser()?.username ?? 'admin',
        kid: getCurrentKid()
    });
    const token = ScopedTokenSigner.sign(params.userId, tokenId, expiresAt);
    Observability.incrementCounter('fm_scoped_pat_created');

    await writeCredentialAudit({
        tenantId: orgId,
        actorId: authzAuditActor(sender.getUser()),
        operation: 'set',
        credentialKind: 'fm_scoped_pat',
        targetId: tokenId,
        userId: params.userId,
        purpose: params.purpose
    });

    return {tokenId, token, expirationDate: expiresAt.toISOString()};
}

export async function listScopedPATsImpl(
    params: {userId?: string},
    sender: Caller
) {
    const orgId = requireSenderOrg(sender);
    const rows = params.userId
        ? await listScopedPatsByUser(orgId, params.userId)
        : await listScopedPatsByTenant(orgId);
    return buildListResponse(rows, rows.length, rows.length, 0);
}

export async function previewScopedPATImpl(
    params: {
        userId: string;
        boundaryScope: AssignmentScope;
    },
    sender: Caller
) {
    assertGrantorCanManageCredential({
        grantor: sender,
        credentialKind: 'fm_scoped_pat',
        operation: 'create'
    });
    const orgId = requireSenderOrg(sender);
    requireString('userId', params.userId);
    ensureZitadelManagement();
    await assertTargetInTenant(sender, params.userId, orgId);
    await assertTargetNotInstancePrincipal(sender, params.userId);
    if (!isExplicitScope(params.boundaryScope)) {
        throw RpcError.InvalidParams(SCOPE_NOT_EXPLICIT_MESSAGE);
    }
    validateBoundaryActions(params.boundaryScope);
    const rt = tryGetAuthzRuntime();
    if (!rt) throw RpcError.InvalidParams('authz runtime not initialised');
    return previewScopedPatAccess(
        {
            userId: params.userId,
            tenantId: orgId,
            boundaryScope: params.boundaryScope
        },
        {
            buildEffectiveShape: ({userId, tenantId}) =>
                buildEffectiveShape({db: rt.db}, userId, tenantId, [])
        }
    );
}

/** What ScopedPats offers its takers. */
export interface ScopedPatsContract
    extends Pick<
        ScopedPats,
        'revokeAllUserPATsImpl' | 'revokeScopedPATImpl' | 'rotateScopedPATImpl'
    > {}

@Injectable()
export class ScopedPats implements ScopedPatsContract {
    private readonly logger = getLogger('scoped-pats');

    public constructor(
        private readonly sessionNotifications: SessionNotifications,
        private readonly tokenStore: TokenStore,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    async revokeScopedPATImpl(params: {tokenId: string}, sender: Caller) {
        assertGrantorCanManageCredential({
            grantor: sender,
            credentialKind: 'fm_scoped_pat',
            operation: 'revoke'
        });
        const orgId = requireSenderOrg(sender);
        const existing = await getScopedPatByTenantAndId(orgId, params.tokenId);
        if (!existing) throw RpcError.NotFound('scoped pat');
        if (!isSaasMode()) {
            await assertTargetNotInstancePrincipal(sender, existing.userId);
        }
        const revoked = await revokeScopedPat(orgId, params.tokenId);
        if (!revoked) throw RpcError.NotFound('scoped pat');
        this.observabilityRecorder.incrementCounter('fm_scoped_pat_revoked');
        // Kick local sessions + broadcast to peers using the real userId so
        // peers can target the PAT-bound session — empty userId would leave
        // auth windowed until next refresh.
        evictCachedUserByCredentialId(params.tokenId);
        refreshUserSessions(revoked.userId);
        this.sessionNotifications.publishUserSessionSignal(
            'revokeScopedPatForUser',
            {
                kind: 'credential-revoked',
                userId: revoked.userId,
                credentialId: params.tokenId
            }
        );

        await writeCredentialAudit({
            tenantId: orgId,
            actorId: authzAuditActor(sender.getUser()),
            operation: 'clear',
            credentialKind: 'fm_scoped_pat',
            targetId: params.tokenId,
            userId: revoked.userId
        });

        return {success: true};
    }

    // Atomic create-new + revoke-old in one tx. Old PAT is dead at commit, so
    // any live WS session bound to it must be force-refreshed locally and on
    // peers. Real userId in the signal so peers can target the bound session
    // instead of just clearing user cache.
    async rotateScopedPATImpl(
        params: {tokenId: string; expirationDays?: number},
        sender: Caller
    ) {
        assertGrantorCanManageCredential({
            grantor: sender,
            credentialKind: 'fm_scoped_pat',
            operation: 'rotate'
        });
        const orgId = requireSenderOrg(sender);
        requireString('tokenId', params.tokenId);
        const old = await getScopedPatByTenantAndId(orgId, params.tokenId);
        if (!old) throw RpcError.NotFound('scoped pat');
        if (old.revokedAt) throw RpcError.NotFound('scoped pat (revoked)');
        const fenceGeneration = await tokenFenceGeneration(old.userId);
        const kind = await identityDirectory.getUserKind(old.userId);
        const serviceUserBinding = await captureServiceUserBinding(
            old.userId,
            orgId,
            kind
        );
        // Re-check tenant: user may have been removed between create and rotate.
        await assertTargetInTenant(sender, old.userId, orgId);
        await assertTargetNotInstancePrincipal(sender, old.userId, kind);
        const expiresAt = expirationFromDays(params.expirationDays);
        const {newTokenId} = await rotateScopedPatTx({
            fenceGeneration,
            serviceUserBinding,
            tenantId: orgId,
            oldTokenId: params.tokenId,
            userId: old.userId,
            boundaryScope: old.boundaryScope,
            audience: old.audience,
            purpose: old.purpose,
            expiresAt,
            createdBy: sender.getUser()?.username ?? 'admin',
            kid: getCurrentKid()
        });
        const token = ScopedTokenSigner.sign(old.userId, newTokenId, expiresAt);
        evictCachedUserByCredentialId(params.tokenId);
        refreshUserSessions(old.userId);
        this.sessionNotifications.publishUserSessionSignal(
            'rotateScopedPatForUser',
            {
                kind: 'credential-revoked',
                userId: old.userId,
                credentialId: params.tokenId
            }
        );
        this.observabilityRecorder.incrementCounter('fm_scoped_pat_rotated');
        await writeCredentialAudit({
            tenantId: orgId,
            actorId: authzAuditActor(sender.getUser()),
            operation: 'rotate',
            credentialKind: 'fm_scoped_pat',
            targetId: params.tokenId,
            userId: old.userId,
            oldTokenId: params.tokenId,
            newTokenId
        });
        return {
            tokenId: newTokenId,
            token,
            expirationDate: expiresAt.toISOString()
        };
    }

    async revokeAllUserPATsImpl(params: {userId: string}, sender: Caller) {
        assertGrantorCanManageCredential({
            grantor: sender,
            credentialKind: 'fm_scoped_pat',
            operation: 'bulk_revoke'
        });
        const orgId = requireSenderOrg(sender);
        requireString('userId', params.userId);
        if (!isSaasMode()) {
            ensureZitadelManagement();
            await assertTargetInTenant(sender, params.userId, orgId);
            await assertTargetNotInstancePrincipal(sender, params.userId);
        }
        const tokenIds = await this.tokenStore.revokeAllScopedPatsForUser(
            orgId,
            params.userId
        );
        // Evict local entries before broadcasting so no request reads stale.
        for (const tokenId of tokenIds) {
            evictCachedUserByCredentialId(tokenId);
        }
        if (tokenIds.length > 0) {
            // One auth-changed → peers evict full user_t + force refresh.
            refreshUserSessions(params.userId);
            this.sessionNotifications.publishUserSessionSignal(
                'revokeAllScopedPatsForUser',
                {kind: 'auth-changed', userId: params.userId}
            );
        }
        this.observabilityRecorder.incrementCounter(
            'fm_scoped_pat_bulk_revoked',
            tokenIds.length
        );
        // Revoke is committed; audit must not abort the loop or throw. Count
        // and report every missing entry instead of losing them silently.
        const audits = await Promise.allSettled(
            tokenIds.map((tokenId) =>
                writeCredentialAudit({
                    tenantId: orgId,
                    actorId: authzAuditActor(sender.getUser()),
                    operation: 'clear',
                    credentialKind: 'fm_scoped_pat',
                    targetId: tokenId,
                    userId: params.userId,
                    count: tokenIds.length
                })
            )
        );
        const missed = audits.filter((a) => a.status === 'rejected').length;
        if (missed > 0) {
            this.logger.error(
                'bulk PAT revoke for %s: %d of %d audit entries failed to write',
                params.userId,
                missed,
                tokenIds.length
            );
            this.observabilityRecorder.incrementCounter(
                'fm_scoped_pat_audit_failures',
                missed
            );
        }
        return {revokedCount: tokenIds.length};
    }
}
