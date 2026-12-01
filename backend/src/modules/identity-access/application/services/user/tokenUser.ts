// The user a bearer token belongs to, with its rights shape attached. Its own
// module so the WebSocket connection can resolve a token without loading the
// user component.

import {Injectable} from '@nestjs/common';

import {authenticateFleetUserToken} from '../../utils/authn';
import {ensureOrganizationProfile} from '../ports/organizationProfiles.slot';
import {readyTokenUserAuth} from '../ports/tokenUserAuth.slot';
import {attachEffectiveShape} from './authShape';

import type {user_t} from '../../../../../platform/rpc/types';

/** What TokenUserAuth offers its takers. */
export interface TokenUserAuthContract
    extends Pick<TokenUserAuth, 'getUserFromToken'> {}

@Injectable()
export class TokenUserAuth implements TokenUserAuthContract {
    // Per-process guard: lazy-insert organization.profile on first tenant auth.
    private readonly ensuredTenantIds = new Set<string>();

    private ensureTenantProfileOnce(orgId: string | undefined): void {
        if (!orgId || this.ensuredTenantIds.has(orgId)) return;
        this.ensuredTenantIds.add(orgId);
        void ensureOrganizationProfile(orgId);
    }

    // Authenticate via a Zitadel token; rights come from the assignments in the
    // shape attached below.
    async getUserFromToken(
        token: string | undefined,
        sourceIp?: string
    ): Promise<user_t | undefined> {
        const user = await this.getUserFromTokenInner(token, sourceIp);
        if (!user) return user;
        if (user.organizationId)
            this.ensureTenantProfileOnce(user.organizationId);
        // Every authenticated principal carries its shape from here on, so the
        // sync HTTP gates read the same permissions the RPC path does.
        return attachEffectiveShape(user);
    }

    private async getUserFromTokenInner(
        token: string | undefined,
        sourceIp: string | undefined
    ): Promise<user_t | undefined> {
        return authenticateFleetUserToken(token, sourceIp);
    }
}

export async function getUserFromToken(
    token: string | undefined,
    sourceIp?: string
): Promise<user_t | undefined> {
    return readyTokenUserAuth().getUserFromToken(token, sourceIp);
}
