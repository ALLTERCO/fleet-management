import * as path from 'node:path';

import {Injectable} from '@nestjs/common';
import {
    backgroundsPath,
    profilePicturesPath,
    reportImagesPath
} from '@platform/web/utils/webUploadPaths.util';

import {
    safeOrgSegment,
    userCanCrossOrganizations
} from '../../utils/placesDashboardsMediaAssetLibrary.util';
import {isValidPictureUserId} from '../../utils/placesDashboardsProfilePicturePath.util';
import {
    extensionAllowed,
    splitAssetPath
} from '../../utils/placesDashboardsUploadAssetResolver.util';
import {MediaAssetLibrary} from '../mediaAssetLibrary';

import type {UploadAssetKind} from '@platform/web/utils/webUploadAssetTokens.util';
import type express from 'express';
import type {ResolvedUploadAsset} from '../../types/placesDashboardsUploadAssetResolver.types';

/** What UploadAssetResolver offers its takers. */
interface UploadAssetResolverContract
    extends Pick<UploadAssetResolver, 'resolveUploadAsset'> {}

@Injectable()
export class UploadAssetResolver implements UploadAssetResolverContract {
    public constructor(private readonly mediaAssets: MediaAssetLibrary) {}

    // signedPath: a verified token already authorised (kind, path); only shape is checked here
    resolveUploadAsset(
        kind: UploadAssetKind,
        rawPath: string,
        user: express.Request['user'],
        signedPath = false
    ): ResolvedUploadAsset | null {
        const parts = splitAssetPath(rawPath);
        if (!parts) return null;
        if (kind === 'background') {
            return this.resolveBackground(parts, user, signedPath);
        }
        if (kind === 'profilePic') return this.resolveProfilePic(parts);
        return this.resolveReportImage(parts, user, signedPath);
    }

    private resolveBackground(
        parts: string[],
        user: express.Request['user'],
        signedPath: boolean
    ): ResolvedUploadAsset | null {
        const file = parts.at(-1)!;
        const allowed = this.mediaAssets.ALLOWED_BACKGROUND_IMAGE_EXT;
        if (!extensionAllowed(file, allowed)) return null;
        if (parts.length === 1) {
            return {root: backgroundsPath, file};
        }
        if (!signedPath) {
            const orgSeg = safeOrgSegment(user?.organizationId);
            if (!userCanCrossOrganizations(user) && parts[0] !== orgSeg) {
                return null;
            }
        }
        return {root: backgroundsPath, file: path.join(parts[0], file)};
    }

    private resolveProfilePic(parts: string[]): ResolvedUploadAsset | null {
        // `<userId>.png` or the bundled default; the route checks who may see which id.
        const file = parts[0];
        if (parts.length !== 1 || path.extname(file).toLowerCase() !== '.png') {
            return null;
        }
        const id = file.slice(0, -'.png'.length);
        if (file !== 'default.png' && !isValidPictureUserId(id)) return null;
        return {root: profilePicturesPath, file, fallbackFile: 'default.png'};
    }

    private resolveReportImage(
        parts: string[],
        user: express.Request['user'],
        signedPath: boolean
    ): ResolvedUploadAsset | null {
        const file = parts.at(-1)!;
        const allowed = this.mediaAssets.ALLOWED_REPORT_IMAGE_EXT;
        if (!extensionAllowed(file, allowed)) return null;
        if (signedPath) {
            return {root: reportImagesPath, file: path.join(...parts)};
        }
        if (parts.length === 1) {
            // Root files have no tenant owner; provider support only.
            if (!userCanCrossOrganizations(user)) return null;
            return {root: reportImagesPath, file};
        }
        const orgSeg = safeOrgSegment(user?.organizationId);
        if (!userCanCrossOrganizations(user) && parts[0] !== orgSeg) {
            return null;
        }
        return {root: reportImagesPath, file: path.join(parts[0], file)};
    }
}
