import {Injectable} from '@nestjs/common';
import RpcError from '@platform/rpc/types/RpcError';

import {canCrossOrganizationBoundary} from '../../../../identity-access/application/services/authz/crossOrg';
import {assertTargetInTenant} from '../../../../identity-access/application/services/user/tenantGate';
import {readyZitadelService} from '../../../../identity-access/application/utils/zitadel';
import {ProfilePicturePath} from './profilePicturePath';

import type {Caller} from '@platform/rpc/Caller';
import type {PictureActor} from '../../types/placesDashboardsProfilePictureUser.types';

// One rule on every path: only your own picture or one in your own tenant
export async function assertProfilePictureVisible(
    sender: Caller,
    userId: string
): Promise<void> {
    if (sender.getUserId() === userId) return;
    if (canCrossOrganizationBoundary(sender)) return;
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    await assertTargetInTenant(sender, userId, orgId);
}

export function pictureActorFromSender(sender: Caller): PictureActor {
    return {
        userId: sender.getUserId(),
        username: sender.getUser()?.username,
        organizationId: sender.getOrganizationId(),
        canCrossOrganizations: canCrossOrganizationBoundary(sender)
    };
}

// Self is the caller's id; others found by name, ties split by caller's org, else refused
export async function resolvePictureUserId(
    actor: PictureActor,
    targetUsername: string
): Promise<string> {
    if (actor.username === targetUsername && actor.userId) return actor.userId;
    const users = await readyZitadelService().findUsersByUsername(
        targetUsername,
        2
    );
    if (users.length === 1) return users[0].userId;
    if (
        users.length > 1 &&
        !actor.canCrossOrganizations &&
        actor.organizationId
    ) {
        const inOrg: string[] = [];
        for (const user of users) {
            const owner = await readyZitadelService().getUserResourceOwner(
                user.userId
            );
            if (owner === actor.organizationId) inOrg.push(user.userId);
        }
        if (inOrg.length === 1) return inOrg[0];
    }
    throw RpcError.InvalidParams('user not found');
}

// Flat file goes only if no other user holds the name; a failed lookup throws to retry
export async function flatPictureMayBeErased(
    username: string
): Promise<boolean> {
    return (
        (await readyZitadelService().findUsersByUsername(username, 1, true))
            .length === 0
    );
}

/** What ProfilePictureUser offers its takers. */
interface ProfilePictureUserContract
    extends Pick<ProfilePictureUser, 'adoptFlatPictureForRead'> {}

@Injectable()
export class ProfilePictureUser implements ProfilePictureUserContract {
    public constructor(
        private readonly profilePicturePath: ProfilePicturePath
    ) {}

    // Any authorized read moves an old flat file; the no-overwrite link is process-safe
    async adoptFlatPictureForRead(
        userId: string,
        username: string
    ): Promise<void> {
        await this.profilePicturePath.adoptFlatProfilePicture({
            userId,
            username,
            nameBelongsToUser: () =>
                ProfilePictureUser.nameBelongsTo(username, userId)
        });
    }

    // A lookup that fails or finds anything but exactly this user leaves the file where it is.
    private static async nameBelongsTo(
        username: string,
        userId: string
    ): Promise<boolean> {
        try {
            const users = await readyZitadelService().findUsersByUsername(
                username,
                2,
                true
            );
            return users.length === 1 && users[0].userId === userId;
        } catch {
            return false;
        }
    }
}
