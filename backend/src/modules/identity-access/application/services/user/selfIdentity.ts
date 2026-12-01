// The caller's own identity for User.GetMe, built from the session sender.

import {Injectable} from '@nestjs/common';

import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {readOrganizationProfile} from '../ports/organizationProfiles.slot';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {
    SelfActorKind,
    SelfCredentialSummary,
    SelfIdentity as SelfIdentityWire
} from '../../../../../types/api/user';

export type OrganizationNameReader = (
    organizationId: string
) => Promise<string | null>;

export async function readOrganizationName(
    organizationId: string
): Promise<string | null> {
    const profile = await readOrganizationProfile(organizationId);
    return profile?.displayName ?? profile?.name ?? null;
}

export function actorKindOf(sender: Caller): SelfActorKind {
    if (sender.isTrusted()) return 'system';
    if (sender.getCredentialId()) return 'scoped_key';
    return sender.getPrincipalType() === 'service_user'
        ? 'service_account'
        : 'human';
}

function credentialSummaryOf(sender: Caller): SelfCredentialSummary | null {
    const id = sender.getCredentialId();
    if (!id) return null;
    return {
        id,
        audience: [...sender.getCredentialAudience()],
        boundary: sender.getCredentialBoundary() ?? null
    };
}

/** What SelfIdentity offers its takers. */
export interface SelfIdentityContract
    extends Pick<SelfIdentity, 'buildSelfIdentity'> {}

@Injectable()
export class SelfIdentity implements SelfIdentityContract {
    private readonly logger = getLogger('selfIdentity');

    // Per session: the sender's organization is fixed, and GetMe reruns on every
    // permission refresh. A rename shows on the next connection.
    private readonly organizationNameBySession = new WeakMap<
        Caller,
        string | null
    >();

    async buildSelfIdentity(
        sender: Caller,
        readName: OrganizationNameReader = readOrganizationName
    ): Promise<SelfIdentityWire> {
        const user = sender.getUser();
        const email = sender.getEmail();
        return {
            userId: sender.getUserId() ?? null,
            username: user?.username ?? null,
            displayName: user?.displayName ?? null,
            email: email?.address ?? null,
            emailVerified: email?.verified ?? null,
            organizationId: sender.getOrganizationId() ?? null,
            organizationName: await this.organizationNameFor(sender, readName),
            actorKind: actorKindOf(sender),
            credential: credentialSummaryOf(sender)
        };
    }

    private async organizationNameFor(
        sender: Caller,
        readName: OrganizationNameReader
    ): Promise<string | null> {
        const organizationId = sender.getOrganizationId();
        if (!organizationId) return null;
        if (this.organizationNameBySession.has(sender)) {
            return this.organizationNameBySession.get(sender) ?? null;
        }
        const name = await this.readNameOrNull(organizationId, readName);
        if (name !== undefined)
            this.organizationNameBySession.set(sender, name);
        return name ?? null;
    }

    // Display-only: identity and permissions must still load when it fails.
    private async readNameOrNull(
        organizationId: string,
        readName: OrganizationNameReader
    ): Promise<string | null | undefined> {
        try {
            return await readName(organizationId);
        } catch (err) {
            this.logger.warn(
                'organization name unavailable org=%s',
                organizationId,
                {
                    err
                }
            );
            return undefined;
        }
    }
}
