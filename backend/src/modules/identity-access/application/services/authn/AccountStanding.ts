// A person's credentials stop working when the identity provider stops the
// account, even if no Zitadel event reaches Fleet: every recognised person is
// re-checked against an account state cached for at most
// tuning.zitadel.accountStateTtlMs. Zitadel failures propagate (fail closed).

import {Injectable} from '@nestjs/common';

import {runtimeMetadata, tuning} from '../../../../../platform/config';
import {isSaasDeploymentMode} from '../../../../../platform/config/services/configDeploymentMode.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {SingleFlight} from '../../../../../platform/shared/services/singleFlight';
import {getDeploymentTopology, identityDirectory} from '../../utils/identity';
import {hasFleetManagerAccess} from '../authz/coarse/AuthContextResolver';
import {hasPlatformAdminAuthority} from '../authz/coarse/PlatformAdminResolver';
import {readyAccountStanding} from '../ports/accountStanding.slot';
import {
    cacheAccountState,
    currentEvictionGeneration,
    getCachedAccountState
} from '../user/cache';
import {userHasPresenceInTenant} from '../user/tokenStore';

import type {user_t} from '../../../../../platform/rpc/types';
import type {
    UserAccountStanding,
    UserKind
} from '../../types/identity/IdentityDirectory';

type StandingRefusal =
    | 'account_not_active'
    | 'account_changed'
    | 'no_fleet_access'
    | 'platform_access_removed';

/** What AccountStanding offers its takers. */
export interface AccountStandingContract
    extends Pick<AccountStanding, 'hasAccountStanding'> {}

@Injectable()
export class AccountStanding implements AccountStandingContract {
    private readonly logger = getLogger('authn');

    private readonly accountStateLoads = new SingleFlight<string, boolean>(
        'account_state'
    );

    private readonly credentialStandingLoads = new SingleFlight<
        string,
        UserAccountStanding
    >('credential_standing');

    private loadCredentialStanding(userId: string, generation: number) {
        const key = JSON.stringify([userId, generation]);
        if (
            this.credentialStandingLoads.size() >=
                tuning.zitadel.accountStateCacheMax &&
            !this.credentialStandingLoads.peek(key)
        )
            return identityDirectory.getUserAccountStanding(userId);
        return this.credentialStandingLoads.run(key, () =>
            identityDirectory.getUserAccountStanding(userId)
        );
    }

    // Service tokens are deployment secrets, not a person's credential.
    private isServicePrincipal(user: user_t): boolean {
        return user.group === 'automation_service';
    }

    private async loadAccountState(userId: string): Promise<boolean> {
        const evictionGeneration = currentEvictionGeneration();
        const active = await identityDirectory.userAccountActive(userId);
        cacheAccountState(userId, {active, evictionGeneration});
        return active;
    }

    private async accountActive(userId: string): Promise<boolean> {
        const cached = getCachedAccountState(userId);
        if (cached !== undefined) return cached;
        return this.accountStateLoads.run(userId, () =>
            this.loadAccountState(userId)
        );
    }

    // A Fleet-issued key works only while its owner still holds access here.
    private async credentialOwnerHasFleetAccess(input: {
        userId: string;
        user: user_t;
        kind: UserKind | null;
    }): Promise<boolean> {
        const tenantId = input.user.organizationId;
        if (!tenantId) return false;
        const kind = input.kind;
        if (!kind) return false;
        if (
            isSaasDeploymentMode(runtimeMetadata.deploymentMode) &&
            kind.resourceOwner !== tenantId
        )
            return false;
        if (kind.machine) {
            if (kind.organizationId !== tenantId) return false;
            const current = kind.serviceUserCredentialBinding;
            const issued = input.user.credentialServiceUserBinding;
            if (current) {
                if (
                    current.organizationId !== tenantId ||
                    issued?.version !== current.version ||
                    issued.organizationId !== current.organizationId ||
                    issued.epoch !== current.epoch
                )
                    return false;
            } else if (issued) return false;
        } else if (input.user.credentialServiceUserBinding) return false;
        return hasFleetManagerAccess({
            userId: input.userId,
            tenantId,
            isPlatformAdmin: () =>
                isSaasDeploymentMode(runtimeMetadata.deploymentMode)
                    ? Promise.resolve(false)
                    : hasPlatformAdminAuthority({
                          userId: input.userId,
                          organizationId: tenantId,
                          platformOrgId: getDeploymentTopology().platformOrgId,
                          identityDirectory
                      }),
            hasFineGrainedAccess: (query) =>
                userHasPresenceInTenant(query.tenantId, query.userId)
        });
    }

    private async refusal(user: user_t): Promise<StandingRefusal | null> {
        const userId = user.userId;
        if (!userId) return 'account_not_active';
        if (
            isSaasDeploymentMode(runtimeMetadata.deploymentMode) &&
            user.isPlatformAdmin
        ) {
            return 'platform_access_removed';
        }
        let kind: UserKind | null = null;
        if (user.credentialId) {
            const evictionGeneration = currentEvictionGeneration();
            const standing = await this.loadCredentialStanding(
                userId,
                evictionGeneration
            );
            cacheAccountState(userId, {
                active: standing.active,
                evictionGeneration
            });
            if (!standing.active) return 'account_not_active';
            kind = standing.kind;
        } else if (!(await this.accountActive(userId)))
            return 'account_not_active';
        if (user.isPlatformAdmin) {
            const {platformOrgId} = getDeploymentTopology();
            if (
                !platformOrgId ||
                !(await identityDirectory.userBelongsToTenant({
                    userId,
                    tenantId: platformOrgId
                })) ||
                !(await hasPlatformAdminAuthority({
                    userId,
                    organizationId: platformOrgId,
                    platformOrgId,
                    identityDirectory
                }))
            )
                return 'platform_access_removed';
        }
        if (
            user.credentialId &&
            !(await this.credentialOwnerHasFleetAccess({userId, user, kind}))
        ) {
            return 'no_fleet_access';
        }
        return null;
    }

    /** False when the owner of a recognised credential may no longer use it. */
    async hasAccountStanding(user: user_t): Promise<boolean> {
        if (this.isServicePrincipal(user)) return true;
        const evictionGeneration = currentEvictionGeneration();
        let refusal = await this.refusal(user);
        if (
            refusal === null &&
            evictionGeneration !== currentEvictionGeneration()
        )
            refusal = 'account_changed';
        if (refusal === null) return true;
        this.logger.info(
            'credential refused: user=%s credential=%s reason=%s',
            user.userId ?? 'none',
            user.credentialId ?? 'session',
            refusal
        );
        return false;
    }
}

export async function hasAccountStanding(user: user_t): Promise<boolean> {
    return readyAccountStanding().hasAccountStanding(user);
}
