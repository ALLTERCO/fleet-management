// The slot behind identity-access's asset files port; app wiring fills it before boot.
import type {Caller} from '../../../../../platform/rpc/Caller';
import type {AssetFiles} from '../../../public/ports/identityAccess.assetFiles.port';
import type {IdentityUploadTicket} from '../../../public/types/identityAccess.types';

// One slot, filled by app wiring before boot.
const slot: {files?: AssetFiles} = {};

export function setAssetFiles(files: AssetFiles | undefined): void {
    slot.files = files;
}

/** The file name of a user's profile picture; throws while unset (no path is invented). */
export function profilePictureFileName(userId: string): string {
    if (!slot.files) throw new Error('asset_files_unset');
    return slot.files.profilePictureFileName(userId);
}

/** Removes a user's profile picture; rejects while unset. */
export function removeProfilePicture(userId: string): Promise<boolean> {
    return slot.files
        ? slot.files.removeProfilePicture(userId)
        : Promise.reject(new Error('asset_files_unset'));
}

/** Erases every picture of an erased user; rejects while unset. */
export function deleteProfilePicturesForErasure(
    userId: string,
    usernames: readonly string[],
    mayEraseFlat: (username: string) => Promise<boolean>
): Promise<number> {
    return slot.files
        ? slot.files.deleteProfilePicturesForErasure(
              userId,
              usernames,
              mayEraseFlat
          )
        : Promise.reject(new Error('asset_files_unset'));
}

/** True when the flat picture of this username may be erased; rejects while unset. */
export function flatPictureMayBeErased(username: string): Promise<boolean> {
    return slot.files
        ? slot.files.flatPictureMayBeErased(username)
        : Promise.reject(new Error('asset_files_unset'));
}

/** The user id whose picture the sender asks for; rejects while unset. */
export function pictureUserId(
    sender: Caller,
    targetUsername: string
): Promise<string> {
    return slot.files
        ? slot.files.pictureUserId(sender, targetUsername)
        : Promise.reject(new Error('asset_files_unset'));
}

/** Rejects when the sender may not see the picture, and while unset. */
export function assertProfilePictureVisible(
    sender: Caller,
    userId: string
): Promise<void> {
    return slot.files
        ? slot.files.assertProfilePictureVisible(sender, userId)
        : Promise.reject(new Error('asset_files_unset'));
}

/** Moves a legacy flat picture to the user id; rejects while unset. */
export function adoptFlatPictureForRead(
    userId: string,
    username: string
): Promise<void> {
    return slot.files
        ? slot.files.adoptFlatPictureForRead(userId, username)
        : Promise.reject(new Error('asset_files_unset'));
}

/** Issues an upload ticket for the sender's profile picture; rejects while unset. */
export function profilePictureUploadTicket(
    sender: Caller,
    username: string
): Promise<IdentityUploadTicket> {
    return slot.files
        ? slot.files.profilePictureUploadTicket(sender, username)
        : Promise.reject(new Error('asset_files_unset'));
}
