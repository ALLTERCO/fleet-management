import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {verifyUploadAssetPath} from '@platform/web/services/webUploadAssetTokens.service';
import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';

import {assertProfilePictureVisible} from '../../uploads/profilePictureUser';
import {UploadAssetResolver} from '../uploadAssetResolver';

import type {UploadAssetKind} from '@platform/web/utils/webUploadAssetTokens.util';
import type express from 'express';
import type {ResolvedUploadAsset} from '../../../types/placesDashboardsUploadAssetResolver.types';

/** The upload asset routes (backgrounds, profile pictures, report images); WebRoutes registers them. */
interface UploadAssetRoutesContract {
    registerUploadAssetRoutes(app: express.Express): void;
}

@Injectable()
export class UploadAssetRoutes implements UploadAssetRoutesContract {
    public constructor(
        private readonly guards: IdentityAccessWebGuards,
        private readonly uploadAssetResolver: UploadAssetResolver
    ) {}

    private paramPath(value: unknown): string {
        if (Array.isArray(value)) return value.join('/');
        return typeof value === 'string' ? value : '';
    }

    private sendResolvedAsset(
        resolved: ResolvedUploadAsset,
        res: express.Response,
        next: express.NextFunction
    ): void {
        const maxAgeSec = tuning.upload.assetCacheMaxAgeSec;
        const headers = {
            'Cache-Control':
                maxAgeSec > 0 ? `private, max-age=${maxAgeSec}` : 'no-store',
            'X-Content-Type-Options': 'nosniff'
        };
        res.sendFile(
            resolved.file,
            {
                root: resolved.root,
                dotfiles: 'deny',
                headers,
                lastModified: true,
                maxAge: maxAgeSec > 0 ? maxAgeSec * 1000 : 0
            },
            (err) => {
                if (!err) return;
                if (resolved.fallbackFile && !res.headersSent) {
                    res.sendFile(
                        resolved.fallbackFile,
                        {
                            root: resolved.root,
                            dotfiles: 'deny',
                            headers,
                            lastModified: true,
                            maxAge: maxAgeSec > 0 ? maxAgeSec * 1000 : 0
                        },
                        // Fallback is the bundled default; a failure means a broken image, so surface it
                        (fallbackErr) => {
                            if (fallbackErr && !res.headersSent)
                                next(fallbackErr);
                        }
                    );
                    return;
                }
                if (!res.headersSent)
                    res.status(404).json({error: 'Not found'});
                else next(err);
            }
        );
    }

    // A profile picture other than the default is visible only to senders allowed to see its owner.
    private async profilePictureVisible(
        req: express.Request,
        assetPath: string
    ): Promise<boolean> {
        const userId = assetPath.endsWith('.png')
            ? assetPath.slice(0, -'.png'.length)
            : '';
        const user = req.user;
        if (!user) return false;
        try {
            const sender = await senderFromUser(user, {sourceIp: req.ip});
            await assertProfilePictureVisible(sender, userId);
            return true;
        } catch {
            return false;
        }
    }

    private uploadAssetHandler(kind: UploadAssetKind) {
        return async (
            req: express.Request,
            res: express.Response,
            next: express.NextFunction
        ) => {
            const assetPath = this.paramPath(req.params.assetPath);
            const signed = verifyUploadAssetPath(
                kind,
                assetPath,
                req.query.assetToken
            );
            const loggedIn =
                !!req.token &&
                !!req.user &&
                req.user.username !==
                    identityAccess.unauthorizedUser().username;
            if (!signed && !loggedIn) {
                this.guards.isLoggedIn(req, res, next);
                return;
            }
            if (
                kind === 'profilePic' &&
                !signed &&
                assetPath !== 'default.png' &&
                !(await this.profilePictureVisible(req, assetPath))
            ) {
                res.status(404).json({error: 'Not found'});
                return;
            }
            const resolved = this.uploadAssetResolver.resolveUploadAsset(
                kind,
                assetPath,
                req.user,
                signed
            );
            if (!resolved) {
                res.status(404).json({error: 'Not found'});
                return;
            }
            this.sendResolvedAsset(resolved, res, next);
        };
    }

    public registerUploadAssetRoutes(app: express.Express): void {
        app.get(
            '/uploads/backgrounds/*assetPath',
            this.uploadAssetHandler('background')
        );
        app.get(
            '/uploads/profilePics/*assetPath',
            this.uploadAssetHandler('profilePic')
        );
        app.get(
            '/uploads/reportImages/*assetPath',
            this.uploadAssetHandler('reportImage')
        );
    }
}
