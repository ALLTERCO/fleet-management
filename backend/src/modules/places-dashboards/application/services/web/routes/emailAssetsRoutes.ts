// Email attachment upload and inline download; notifications:* gates mirror the RPC rules

import fs from 'node:fs/promises';

import {httpStatusFor} from '@contracts/errors';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {envInt} from '@platform/config/envReader';
import RpcError from '@platform/rpc/types/RpcError';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {applyInertContentHeaders} from '@platform/web/utils/webInertContent.util';
import {paramStr} from '@platform/web/utils/webParams.util';
import {
    createUploadMulter,
    requireUploadCaller,
    singleUpload
} from '@platform/web/utils/webUploadMiddleware.util';
import express from 'express';

import {
    deleteAsset,
    getAssetBytes,
    getAssetMetadata,
    isAllowedContentType,
    listAssets
} from '../../ports/emailAssets.slot';
import {FileTransfer} from '../../uploads/fileTransfer';
import {consumeUploadTicket} from '../../uploadTickets';

// nosniff stops the browser treating a mislabelled inline stream as active content
export function applyAssetDownloadHeaders(
    res: express.Response,
    asset: {filename: string; contentType: string}
): void {
    res.setHeader('Content-Type', asset.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
        'Content-Disposition',
        `inline; filename="${asset.filename.replace(/"/g, '')}"`
    );
    res.setHeader('Cache-Control', 'private, max-age=600');
    applyInertContentHeaders(res, {frameAncestors: "'self'"});
}

/** The email attachment router that WebRoutes mounts. */
interface EmailAssetsRouterSource {
    readonly router: express.Router;
}

/** The email attachment routes; WebRoutes mounts the router under /api/notifications behind isLoggedIn. */
@Injectable()
export class EmailAssetsRoutes implements EmailAssetsRouterSource {
    private static readonly MAX_FILE_BYTES = envInt(
        'FM_EMAIL_ATTACHMENT_MAX_BYTES',
        5 * 1024 * 1024,
        1024
    );

    private readonly logger = getLogger('email-assets');

    public readonly router: express.Router;

    public constructor(
        private readonly guards: IdentityAccessWebGuards,
        private readonly fileTransfer: FileTransfer
    ) {
        const router = express.Router();

        const upload = createUploadMulter(EmailAssetsRoutes.MAX_FILE_BYTES);

        router.post(
            '/email-assets',
            this.guards.requiresAnyPermission(
                'notifications:create',
                'notifications:update'
            ),
            httpRouteLimit({
                name: 'email-asset-upload',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            requireUploadCaller({organization: true}),
            singleUpload(upload, 'file'),
            (req, res) => this.handleUpload(req, res)
        );

        router.get(
            '/email-assets/:id',
            this.guards.requiresAnyPermission('notifications:read'),
            httpRouteLimit({
                name: 'email-asset-download',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            (req, res) => this.handleDownload(req, res)
        );

        this.router = router;
    }

    private async handleUpload(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const organizationId = req.user?.organizationId;
        const file = req.file;
        if (!organizationId) {
            if (file)
                await bestEffort(
                    'unlink.email-asset-temp',
                    fs.unlink(file.path)
                );
            res.status(403).json({error: 'no organization context'});
            return;
        }
        if (!file) {
            res.status(400).json({error: 'no file in "file" form field'});
            return;
        }
        try {
            await this.storeUpload(req, res, organizationId, file);
        } catch (err) {
            this.logger.warn(
                'email asset upload failed org=%s err=%s',
                organizationId,
                err instanceof Error ? err.message : String(err)
            );
            if (err instanceof RpcError) {
                res.status(httpStatusFor(err.code)).json({
                    error: err.message,
                    code: err.code
                });
                return;
            }
            const msg = err instanceof Error ? err.message : String(err);
            const code = /quota exceeded/i.test(msg) ? 413 : 500;
            res.status(code).json({error: msg});
        } finally {
            await bestEffort(
                'unlink.email-asset-replace-temp',
                fs.unlink(file.path)
            );
        }
    }

    /** Checks the content type and upload ticket, then stores the file; the caller unlinks the temp file. */
    private async storeUpload(
        req: express.Request,
        res: express.Response,
        organizationId: string,
        file: NonNullable<express.Request['file']>
    ): Promise<void> {
        const contentType = (file.mimetype || '').toLowerCase();
        if (!isAllowedContentType(contentType)) {
            res.status(400).json({
                error: `content type "${contentType}" not allowed — set FM_EMAIL_ASSETS_CONTENT_TYPES to extend`
            });
            return;
        }
        if (
            !(await consumeUploadTicket({
                token: req.body?.ticket ?? req.query?.ticket,
                kind: 'email_asset',
                user: req.user
            }))
        ) {
            res.status(403).json({error: 'Invalid upload ticket'});
            return;
        }
        const inserted = await this.fileTransfer.processEmailAssetUpload({
            tempPath: file.path,
            organizationId,
            originalName: file.originalname,
            contentType
        });
        res.json(inserted);
    }

    private async handleDownload(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const organizationId = req.user?.organizationId;
        const id = Number.parseInt(paramStr(req.params.id), 10);
        if (!organizationId) {
            res.status(403).json({error: 'no organization context'});
            return;
        }
        if (!Number.isInteger(id) || id < 1) {
            res.status(400).json({error: 'invalid id'});
            return;
        }
        try {
            const asset = await getAssetBytes(organizationId, id);
            if (!asset) {
                res.status(404).json({error: 'asset not found'});
                return;
            }
            applyAssetDownloadHeaders(res, asset);
            res.end(asset.bytes);
        } catch (err) {
            this.logger.warn(
                'email asset download failed org=%s id=%d err=%s',
                organizationId,
                id,
                err instanceof Error ? err.message : String(err)
            );
            res.status(500).json({error: 'asset fetch failed'});
        }
    }
}

// Exposed for List/Get/Delete RPCs; bytes stay HTTP so <img src> works directly
export {deleteAsset, getAssetMetadata, listAssets};
