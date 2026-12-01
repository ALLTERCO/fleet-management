// identity-access's asset files port: the profile picture work it asks for.
// App wiring fills it before boot; identity-access never imports
// places-dashboards itself.
import type {Caller} from '../../../../platform/rpc/Caller';
import type {IdentityUploadTicket} from '../types/identityAccess.types';

/** What identity-access asks the picture store. The app fills it at start. */
export abstract class AssetFiles {
    /** The file name of a user's profile picture. */
    public abstract profilePictureFileName(userId: string): string;
    /** Removes a user's profile picture; true when one was removed. */
    public abstract removeProfilePicture(userId: string): Promise<boolean>;
    /** Erases every picture of an erased user; the number removed. */
    public abstract deleteProfilePicturesForErasure(
        userId: string,
        usernames: readonly string[],
        mayEraseFlat: (username: string) => Promise<boolean>
    ): Promise<number>;
    /** True when no other user still owns the flat picture of this username. */
    public abstract flatPictureMayBeErased(username: string): Promise<boolean>;
    /** The user id whose picture the sender asks for by username. */
    public abstract pictureUserId(
        sender: Caller,
        targetUsername: string
    ): Promise<string>;
    /** Rejects when the sender may not see this user's picture. */
    public abstract assertProfilePictureVisible(
        sender: Caller,
        userId: string
    ): Promise<void>;
    /** Moves a legacy flat picture to the user id before it is read. */
    public abstract adoptFlatPictureForRead(
        userId: string,
        username: string
    ): Promise<void>;
    /** Issues an upload ticket for the sender's profile picture. */
    public abstract profilePictureUploadTicket(
        sender: Caller,
        username: string
    ): Promise<IdentityUploadTicket>;
}
