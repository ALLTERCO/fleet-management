import fs from 'node:fs/promises';
import path from 'node:path';

import {Injectable} from '@nestjs/common';
import RpcError from '@platform/rpc/types/RpcError';
import {getLogger} from '@platform/shared/services/logging/logger';
import {profilePicturesPath} from '@platform/web/utils/webUploadPaths.util';

import {
    isValidPictureUserId,
    isValidPictureUsername
} from '../../utils/placesDashboardsProfilePicturePath.util';

// The single name of a profile picture: `<userId>.png` under the pictures root.
export function profilePictureFileName(userId: string): string {
    if (!isValidPictureUserId(userId)) {
        throw RpcError.InvalidParams('invalid user id');
    }
    return `${userId}.png`;
}

export function profilePictureAbsPath(userId: string): string {
    return path.join(profilePicturesPath, profilePictureFileName(userId));
}

function flatPath(username: string): string {
    return path.join(profilePicturesPath, `${username}.png`);
}

async function unlinkIfPresent(file: string): Promise<boolean> {
    try {
        await fs.unlink(file);
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
    }
}

interface FlatAdoption {
    userId: string;
    username: string;
    /** True only when exactly one user in the instance has this name and it is `userId`. */
    nameBelongsToUser: () => Promise<boolean>;
}

export async function removeProfilePicture(userId: string): Promise<boolean> {
    return unlinkIfPresent(profilePictureAbsPath(userId));
}

// Erase <userId>.png, and flat <username>.png only if mayEraseFlat says nobody else has it
export async function deleteProfilePicturesForErasure(
    userId: string,
    usernames: readonly string[],
    mayEraseFlat: (username: string) => Promise<boolean>
): Promise<number> {
    let removed = 0;
    if (isValidPictureUserId(userId) && (await removeProfilePicture(userId))) {
        removed++;
    }
    for (const username of new Set(usernames)) {
        if (!isValidPictureUsername(username)) continue;
        if (!(await mayEraseFlat(username))) continue;
        if (await unlinkIfPresent(flatPath(username))) removed++;
    }
    return removed;
}

/** What ProfilePicturePath offers its takers. */
interface ProfilePicturePathContract
    extends Pick<ProfilePicturePath, 'adoptFlatProfilePicture'> {}

@Injectable()
export class ProfilePicturePath implements ProfilePicturePathContract {
    private readonly logger = getLogger('profile-picture');

    // An old `<username>.png` moves to `<userId>.png` once, and never over an existing picture.
    async adoptFlatProfilePicture(input: FlatAdoption): Promise<boolean> {
        if (!isValidPictureUsername(input.username)) return false;
        const target = profilePictureAbsPath(input.userId);
        if (await ProfilePicturePath.exists(target)) return false;
        const flat = flatPath(input.username);
        if (flat === target || !(await ProfilePicturePath.exists(flat)))
            return false;
        if (!(await input.nameBelongsToUser())) return false;
        // link fails on an existing target, so a newer picture is never replaced.
        try {
            await fs.link(flat, target);
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === 'ENOENT' || code === 'EEXIST') return false;
            throw error;
        }
        // Both names point at the same file now; if the old one cannot go, keep both.
        try {
            await unlinkIfPresent(flat);
        } catch (error) {
            this.logger.warn('Could not remove the old profile picture name', {
                err: error
            });
        }
        return true;
    }

    private static async exists(file: string): Promise<boolean> {
        return fs.stat(file).then(
            (stat) => stat.isFile(),
            () => false
        );
    }
}
