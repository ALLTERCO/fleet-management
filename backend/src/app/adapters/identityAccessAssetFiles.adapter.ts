import {Injectable} from '@nestjs/common';

import {AssetFiles} from '../../modules/identity-access/public/ports/identityAccess.assetFiles.port';
import {
    deleteProfilePicturesForErasure,
    profilePictureFileName,
    removeProfilePicture
} from '../../modules/places-dashboards/application/services/uploads/profilePicturePath';
import {
    assertProfilePictureVisible,
    flatPictureMayBeErased,
    ProfilePictureUser,
    pictureActorFromSender,
    resolvePictureUserId
} from '../../modules/places-dashboards/application/services/uploads/profilePictureUser';
import {
    issueUploadTicket,
    uploadTicketResponse,
    uploadTicketUserFromSender
} from '../../modules/places-dashboards/application/services/uploadTickets';

import type {IdentityUploadTicket} from '../../modules/identity-access/public/types/identityAccess.types';
import type {Caller} from '../../platform/rpc/Caller';

/** identity-access's asset files port over places-dashboards' picture store. */
@Injectable()
export class IdentityAccessAssetFilesAdapter extends AssetFiles {
    public constructor(
        private readonly profilePictureUser: ProfilePictureUser
    ) {
        super();
    }

    public profilePictureFileName(userId: string): string {
        return profilePictureFileName(userId);
    }

    public removeProfilePicture(userId: string): Promise<boolean> {
        return removeProfilePicture(userId);
    }

    public deleteProfilePicturesForErasure(
        userId: string,
        usernames: readonly string[],
        mayEraseFlat: (username: string) => Promise<boolean>
    ): Promise<number> {
        return deleteProfilePicturesForErasure(userId, usernames, mayEraseFlat);
    }

    public flatPictureMayBeErased(username: string): Promise<boolean> {
        return flatPictureMayBeErased(username);
    }

    public pictureUserId(
        sender: Caller,
        targetUsername: string
    ): Promise<string> {
        return resolvePictureUserId(
            pictureActorFromSender(sender),
            targetUsername
        );
    }

    public assertProfilePictureVisible(
        sender: Caller,
        userId: string
    ): Promise<void> {
        return assertProfilePictureVisible(sender, userId);
    }

    public adoptFlatPictureForRead(
        userId: string,
        username: string
    ): Promise<void> {
        return this.profilePictureUser.adoptFlatPictureForRead(
            userId,
            username
        );
    }

    public async profilePictureUploadTicket(
        sender: Caller,
        username: string
    ): Promise<IdentityUploadTicket> {
        return uploadTicketResponse(
            await issueUploadTicket({
                kind: 'profile_picture',
                user: uploadTicketUserFromSender(sender),
                payload: {username}
            })
        );
    }
}
