// identity-access's callers topic facade: builds the callers RPC code runs as.
// Stateless one-line forwards, so code outside Nest may build it with new.

import {Injectable} from '@nestjs/common';

import RpcError from '../../../../platform/rpc/types/RpcError';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import CommandSender, {
    loadOrgMembership,
    readOrgMembership
} from '../../application/services/authz/CommandSender';
import {actorKindOf} from '../../application/services/user/selfIdentity';
import {getScopedPatByTenantAndId} from '../../application/services/user/tokenStore';

import type {Caller} from '../../../../platform/rpc/Caller';
import type {CallerFields} from '../../../../platform/rpc/callerFactory';
import type {PrincipalType, user_t} from '../../../../platform/rpc/types';
import type {SelfActorKind} from '../../../../types/api/user';
import type {ScopedPatRow} from '../../application/services/user/tokenStore';
import type {CallerOptions} from '../types/identityAccess.callers.types';

@Injectable()
export class IdentityAccessCallersFacade {
    /**
     * A caller for a user record, without loading its access data.
     * trusted=true only via CommandSender.INTERNAL / .PLUGIN constructor opts,
     * never inferred from user.group (closes a dev-mode DB-seed foot-gun).
     */
    public buildCaller(user: user_t, options: CallerOptions = {}): Caller {
        const roles = user.roles ?? (user.group ? [user.group] : []);
        return this.callerFromFields({
            permissions: user.permissions ?? [],
            roles,
            username: user.username,
            displayName: user.displayName,
            email: user.email,
            emailVerified: user.emailVerified,
            userId: user.userId,
            organizationId: user.organizationId,
            tenantPinned: user.tenantPinned,
            isPlatformAdmin: user.isPlatformAdmin,
            mfaPresent: user.mfaPresent,
            sourceIp: options.sourceIp,
            socket: options.socket,
            credentialBoundary: user.credentialBoundary,
            credentialAudience: user.credentialAudience,
            v2Shape: user.effectiveShape,
            principalType: this.principalTypeOf(user),
            credentialId: user.credentialId
        });
    }

    /** A caller for a user record with what sync checks read already loaded. */
    public async callerFromUser(
        user: user_t,
        options: CallerOptions = {}
    ): Promise<Caller> {
        const caller = this.buildCaller(user, options) as CommandSender;
        try {
            // A shape from login or a scoped token is kept; it still needs the
            // org's devices and places, as a WebSocket sender has them.
            if (user.effectiveShape) await caller.loadAccessData();
            else await caller.loadV2EffectiveShape();
        } catch (err) {
            if (err instanceof RpcError) throw err;
            // Log stack server-side; never ship it to the client. The wire
            // error carries a generic reason so the transport maps to 503,
            // not 500.
            getLogger('senderFromUser').error(
                'sender access load failed for user=%s org=%s',
                user.username,
                user.organizationId,
                {err}
            );
            throw RpcError.Unavailable(
                'authz-shape',
                'effective-shape load failed'
            );
        }
        return caller;
    }

    /** A caller from stored or hand-built sender fields. */
    public callerFromFields(fields: CallerFields): Caller {
        return new CommandSender(fields);
    }

    /** The one trusted backend-internal caller. */
    public internalCaller(): Caller {
        return CommandSender.INTERNAL;
    }

    /** The one trusted plugin caller. */
    public pluginCaller(): Caller {
        return CommandSender.PLUGIN;
    }

    /** An org's device membership, if loaded at its current access version. */
    public readOrgMembership(
        orgId: string
    ): ReturnType<typeof readOrgMembership> {
        return readOrgMembership(orgId);
    }

    /** Loads an org's device membership once per access version. */
    public loadOrgMembership(
        orgId: string
    ): ReturnType<typeof loadOrgMembership> {
        return loadOrgMembership(orgId);
    }

    /** Whether the caller is a system, a scoped key, a service account or a human. */
    public actorKindOf(sender: Caller): SelfActorKind {
        return actorKindOf(sender);
    }

    /** The scoped key row of an organization and key id, revoked or expired rows included. */
    public getScopedPatByTenantAndId(
        tenantId: string,
        tokenId: string
    ): Promise<ScopedPatRow | undefined> {
        return getScopedPatByTenantAndId(tenantId, tokenId);
    }

    // Service accounts (nodered/grafana) carry group 'automation_service'; FM-issued
    // PATs carry a credentialId. Both are automations — everything else is a human.
    private principalTypeOf(user: user_t): PrincipalType {
        if (user.group === 'automation_service' || user.credentialId) {
            return 'service_user';
        }
        return 'user';
    }
}
