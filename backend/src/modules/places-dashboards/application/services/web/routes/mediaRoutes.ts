import * as fs from 'node:fs';
import * as fsAsync from 'node:fs/promises';
import * as path from 'node:path';

import {httpStatusFor} from '@contracts/errors';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import RpcError from '@platform/rpc/types/RpcError';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {appendUploadAssetToken} from '@platform/web/services/webUploadAssetTokens.service';
import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';
import {
    createUploadMulter,
    requireUploadCaller,
    singleUpload
} from '@platform/web/utils/webUploadMiddleware.util';
import express from 'express';

import {errorMessage} from '../../../utils/placesDashboardsMedia.util';
import {safeOrgSegment} from '../../../utils/placesDashboardsMediaAssetLibrary.util';
import {isValidPictureUsername} from '../../../utils/placesDashboardsProfilePicturePath.util';
import {
    listBackgrounds,
    listReportImages,
    MediaAssetLibrary,
    MediaAssetNotFoundError,
    MediaAssetPermissionError,
    MediaAssetValidationError
} from '../../mediaAssetLibrary';
import {
    FileTransfer,
    processProfilePictureUpload,
    writeMetadataStrippedOriginal
} from '../../uploads/fileTransfer';
import {
    assertProfilePictureVisible,
    resolvePictureUserId
} from '../../uploads/profilePictureUser';
import {consumeUploadTicket} from '../../uploadTickets';

type RequestWithOrgUser = express.Request & {
    user?: {organizationId?: unknown};
};

type UploadMulter = ReturnType<typeof createUploadMulter>;

export {writeMetadataStrippedOriginal};

/** The media library router that WebRoutes mounts. */
interface MediaRouterSource {
    readonly router: express.Router;
}

/** The media library routes (backgrounds, profile pictures, report images); WebRoutes mounts the router under /media. */
@Injectable()
export class MediaRoutes implements MediaRouterSource {
    private readonly logger = getLogger('web');

    public readonly router: express.Router;

    public constructor(
        private readonly guards: IdentityAccessWebGuards,
        private readonly mediaAssets: MediaAssetLibrary,
        private readonly fileTransfer: FileTransfer
    ) {
        const router = express.Router();

        const upload = createUploadMulter(
            10 * 1024 * 1024,
            (_req, file, cb) => {
                cb(null, file.mimetype.startsWith('image/'));
            }
        );

        const uploadReportImage = createUploadMulter(10 * 1024 * 1024);

        this.registerBackgroundAndProfileRoutes(router, upload);
        this.registerDeleteAndReportImageRoutes(router, uploadReportImage);

        this.router = router;
    }

    private registerBackgroundAndProfileRoutes(
        router: express.Router,
        upload: UploadMulter
    ): void {
        // Admin sees own org dir + root pool; global provider support sees all tenants.
        router.get(
            '/getAllBackgrounds',
            this.guards.isLoggedIn,
            httpRouteLimit({
                name: 'media-list-backgrounds',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            (req, res) => this.handleBackgroundList(req, res)
        );

        // Upload writes to uploads/backgrounds/{orgId}/.
        router.post(
            '/uploadBackground',
            this.guards.requiresAdmin,
            httpRouteLimit({
                name: 'media-upload-background',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            requireUploadCaller({organization: true}),
            singleUpload(upload, 'image'),
            (req, res) => this.handleBackgroundUpload(req, res)
        );

        router.post(
            '/uploadProfilePic',
            this.guards.isLoggedIn,
            httpRouteLimit({
                name: 'media-upload-profile-pic',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            singleUpload(upload, 'image'),
            (req, res) => this.handleProfilePicUpload(req, res)
        );
    }

    private registerDeleteAndReportImageRoutes(
        router: express.Router,
        uploadReportImage: UploadMulter
    ): void {
        // Admins delete in their org subdir, global support anywhere; fileName is [orgSeg/]file
        router.post(
            '/deleteBackground',
            this.guards.requiresAdmin,
            (req, res) => this.handleBackgroundDelete(req, res)
        );

        router.get('/deleteBackground', (_req, res) => {
            return res.status(405).json({error: 'Method not allowed'});
        });

        router.get(
            '/getAllReportImages',
            this.guards.isLoggedIn,
            httpRouteLimit({
                name: 'media-list-report-images',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            (req, res) => this.handleReportImageList(req, res)
        );

        // Shared report-image dir — admin baseline so viewers cannot mint files.
        router.post(
            '/uploadReportImage',
            this.guards.requiresAdmin,
            httpRouteLimit({
                name: 'media-upload-report-image',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            requireUploadCaller({organization: true}),
            singleUpload(uploadReportImage, 'image'),
            (req, res) => this.handleReportImageUpload(req, res)
        );
    }

    private async handleBackgroundList(
        req: express.Request,
        res: express.Response
    ): Promise<express.Response> {
        try {
            return res.json(await listBackgrounds(req.user));
        } catch (err) {
            this.logger.error('Background list failed', {err});
            return res.status(500).json({error: 'Failed to read directory'});
        }
    }

    private async handleBackgroundUpload(
        req: express.Request,
        res: express.Response
    ): Promise<express.Response> {
        const file = req.file;
        if (!file) {
            return res.status(400).json({error: 'No file uploaded'});
        }
        if (!this.mediaAssets.safeBackgroundName(file.originalname)) {
            await this.deleteTempUploadAsync(file.path);
            return res.status(400).json({error: 'Unsupported image type'});
        }
        const orgSeg = MediaRoutes.reqUserOrgSegment(req);
        if (!orgSeg) {
            await this.deleteTempUploadAsync(file.path);
            return res
                .status(403)
                .json({error: 'Authenticated user has no organization'});
        }
        if (
            !(await consumeUploadTicket({
                token: req.body?.ticket ?? req.query?.ticket,
                kind: 'background',
                user: req.user
            }))
        ) {
            await this.deleteTempUploadAsync(file.path);
            return res.status(403).json({error: 'Invalid upload ticket'});
        }
        return this.storeBackground(res, file, orgSeg);
    }

    private async storeBackground(
        res: express.Response,
        file: Express.Multer.File,
        orgSeg: string
    ): Promise<express.Response> {
        try {
            const result = await this.fileTransfer.processBackgroundUpload({
                tempPath: file.path,
                originalName: file.originalname,
                organizationId: orgSeg
            });
            return res.json({
                success: true,
                message: 'Image uploaded successfully',
                ...result
            });
        } catch (err) {
            this.logger.error('Background upload failed', {err});
            return res.status(500).json({error: 'Failed to process image'});
        } finally {
            await this.deleteTempUploadAsync(file.path);
        }
    }

    private async handleProfilePicUpload(
        req: express.Request,
        res: express.Response
    ): Promise<express.Response> {
        const {username} = req.body;
        const file = req.file;

        if (!file) {
            return res.status(400).json({error: 'No file uploaded'});
        }
        if (!username || !isValidPictureUsername(username)) {
            this.deleteTempUpload(file.path);
            return res.status(400).json({error: 'Invalid username'});
        }

        // Self always allowed; cross-user requires global provider support.
        const isSelf = req.user?.username === username;
        if (!isSelf && !this.guards.userCanCrossOrganizations(req.user)) {
            this.deleteTempUpload(file.path);
            return res.status(403).json({
                error: 'Cannot upload profile picture for another user'
            });
        }
        if (
            !(await consumeUploadTicket({
                token: req.body?.ticket ?? req.query?.ticket,
                kind: 'profile_picture',
                user: req.user,
                payload: {username}
            }))
        ) {
            this.deleteTempUpload(file.path);
            return res.status(403).json({error: 'Invalid upload ticket'});
        }
        return this.storeProfilePic(req, res, file, username);
    }

    private async storeProfilePic(
        req: express.Request,
        res: express.Response,
        file: Express.Multer.File,
        username: string
    ): Promise<express.Response> {
        try {
            const userId = await resolvePictureUserId(
                {
                    userId: req.user?.userId,
                    username: req.user?.username,
                    organizationId: req.user?.organizationId,
                    canCrossOrganizations:
                        this.guards.userCanCrossOrganizations(req.user)
                },
                username
            );
            await assertProfilePictureVisible(
                await senderFromUser(req.user as NonNullable<typeof req.user>, {
                    sourceIp: req.ip
                }),
                userId
            );
            const result = await processProfilePictureUpload({
                tempPath: file.path,
                username,
                userId
            });
            // Returned inline so the client doesn't follow up with GetUrl.
            const url = `/uploads/profilePics/${appendUploadAssetToken(
                'profilePic',
                String(result.fileName),
                tuning.upload.assetUrlTtlSec
            )}`;
            return res.json({success: true, url});
        } catch (err) {
            if (err instanceof RpcError) {
                return res.status(httpStatusFor(err.code)).json({
                    error: err.message,
                    code: err.code
                });
            }
            this.logger.error('Profile pic upload failed', {err});
            return res.status(500).json({error: 'Failed to process image'});
        } finally {
            this.deleteTempUpload(file.path);
        }
    }

    private async handleBackgroundDelete(
        req: express.Request,
        res: express.Response
    ): Promise<express.Response> {
        try {
            await this.mediaAssets.deleteBackground(
                req.user,
                req.body?.fileName
            );
            return res.json({
                success: true,
                message: 'Image deleted successfully'
            });
        } catch (err) {
            this.logger.error('Background delete failed', {err});
            const status = MediaRoutes.backgroundDeleteErrorStatus(err);
            return res.status(status).json({
                error:
                    err instanceof Error && status !== 500
                        ? err.message
                        : 'Failed to delete image'
            });
        }
    }

    private async handleReportImageList(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        try {
            res.json(await listReportImages(req.user));
        } catch (error) {
            this.logger.error(
                'Report image list failed: %s',
                errorMessage(error)
            );
            res.status(500).json({
                error: 'Failed to read reportImages directory'
            });
        }
    }

    private async handleReportImageUpload(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const file = req.file;
        const {reportName} = req.body;
        if (!file || !reportName) {
            if (file) await this.deleteTempUploadAsync(file.path);
            res.status(400).json({error: 'Missing image file or reportName'});
            return;
        }
        if (!/^[a-zA-Z0-9_-]+$/.test(reportName)) {
            await this.deleteTempUploadAsync(file.path);
            res.status(400).json({error: 'Invalid reportName'});
            return;
        }
        const ext = path
            .extname(path.basename(file.originalname))
            .toLowerCase();
        if (!this.mediaAssets.ALLOWED_REPORT_IMAGE_EXT.has(ext)) {
            await this.deleteTempUploadAsync(file.path);
            res.status(400).json({error: 'Unsupported image type'});
            return;
        }

        if (
            !(await consumeUploadTicket({
                token: req.body?.ticket ?? req.query?.ticket,
                kind: 'report_image',
                user: req.user
            }))
        ) {
            await this.deleteTempUploadAsync(file.path);
            res.status(403).json({error: 'Invalid upload ticket'});
            return;
        }
        await this.storeReportImage(req, res, file, reportName);
    }

    private async storeReportImage(
        req: express.Request,
        res: express.Response,
        file: Express.Multer.File,
        reportName: string
    ): Promise<void> {
        try {
            const result = await this.fileTransfer.processReportImageUpload({
                tempPath: file.path,
                originalName: file.originalname,
                reportName,
                organizationId: req.user?.organizationId ?? ''
            });
            res.json({success: true, ...result});
        } catch (err) {
            // A refused input (no tenant, bad name) is the caller's fault: stable code, not a 500
            if (err instanceof RpcError) {
                res.status(httpStatusFor(err.code)).json({
                    error: err.message,
                    code: err.code
                });
                return;
            }
            this.logger.error('Report image upload failed', {err});
            res.status(500).json({error: 'Failed to process report image'});
        } finally {
            await this.deleteTempUploadAsync(file.path);
        }
    }

    private deleteTempUpload(filePath: string): void {
        try {
            fs.unlinkSync(filePath);
        } catch (error) {
            this.logger.debug(
                'Temp upload cleanup skipped: %s',
                errorMessage(error)
            );
        }
    }

    private async deleteTempUploadAsync(filePath: string): Promise<void> {
        try {
            await fsAsync.unlink(filePath);
        } catch (error) {
            this.logger.debug(
                'Temp upload cleanup skipped: %s',
                errorMessage(error)
            );
        }
    }

    private static reqUserOrgSegment(req: express.Request): string | null {
        return safeOrgSegment((req as RequestWithOrgUser).user?.organizationId);
    }

    private static backgroundDeleteErrorStatus(err: unknown): number {
        if (err instanceof MediaAssetValidationError) return 400;
        if (err instanceof MediaAssetPermissionError) return 403;
        if (err instanceof MediaAssetNotFoundError) return 404;
        return 500;
    }
}
