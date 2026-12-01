// Org-scoped asset upload (POST) and serve by asset id (GET)

import fs from 'node:fs/promises';

import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {envInt} from '@platform/config/envReader';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {
    applyInertContentHeaders,
    isActiveContentType
} from '@platform/web/utils/webInertContent.util';
import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';
import {sendFileByName} from '@platform/web/utils/webSendFileByName.util';
import {
    createUploadMulter,
    requireUploadCaller,
    singleUpload
} from '@platform/web/utils/webUploadMiddleware.util';
import express from 'express';

import {getAssetById} from '../../../../adapters/repositories/asset/assetRepository';
import {
    formText,
    hasUploadTicket
} from '../../../utils/placesDashboardsAssetUpload.util';
import {AssetStorage} from '../../asset/assetStorage';
import {AssetUpload} from '../../asset/assetUpload';
import {resolveAssetDiskPath} from '../../asset/placesDashboardsAssetPaths.service';
import {
    consumeUploadTicket,
    type UploadTicketUser,
    type VisualAssetResourceKind
} from '../../uploadTickets';

import type {VisualAssetTicketPayload} from '../../../types/placesDashboardsAssetUpload.types';

type UploadedFile = express.Request['file'];

/** The asset library router that WebRoutes mounts. */
interface AssetUploadRouterSource {
    readonly router: express.Router;
}

/** The asset library routes; WebRoutes mounts the router under /api behind isLoggedIn. */
@Injectable()
export class AssetUploadRoutes implements AssetUploadRouterSource {
    private static readonly MAX_FILE_BYTES = envInt(
        'FM_VIRTUAL_IMAGE_MAX_BYTES',
        1024 * 1024,
        1024
    );

    private static readonly VISUAL_ASSET_RESOURCE_KINDS =
        new Set<VisualAssetResourceKind>([
            'virtual-device',
            'bluetooth-device',
            'group'
        ]);

    private readonly logger = getLogger('asset-upload');

    public readonly router: express.Router;

    public constructor(private readonly assetUpload: AssetUpload) {
        const router = express.Router();

        const upload = createUploadMulter(AssetUploadRoutes.MAX_FILE_BYTES);

        router.post(
            '/uploads/asset',
            httpRouteLimit({
                name: 'asset-upload',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            requireUploadCaller({organization: true}),
            singleUpload(upload, 'file'),
            (req, res) => this.handleUpload(req, res)
        );

        router.get(
            '/assets/:id',
            httpRouteLimit({
                name: 'asset-get',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            (req, res) => this.handleGet(req, res)
        );

        this.router = router;
    }

    private async handleUpload(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const file = req.file;
        const cleanup = async () => {
            if (file) {
                await bestEffort(
                    'unlink.asset-upload-temp',
                    fs.unlink(file.path)
                );
            }
        };
        try {
            await this.storeUpload(req, res, file, cleanup);
        } catch (err) {
            this.logger.warn(
                'asset upload failed user=%s err=%s',
                req.user?.username ?? '?',
                err instanceof Error ? err.message : String(err)
            );
            res.status(500).json({error: 'upload failed'});
        } finally {
            await cleanup();
        }
    }

    /** A ticketed visual upload consumes its ticket; any other upload needs devices:update. */
    private async passesUploadGate(
        req: express.Request,
        user: UploadTicketUser,
        res: express.Response,
        cleanup: () => Promise<void>
    ): Promise<boolean> {
        if (hasUploadTicket(req.body)) {
            if (
                !(await AssetUploadRoutes.consumeVisualAssetTicket({
                    body: req.body,
                    user
                }))
            ) {
                await cleanup();
                res.status(403).json({error: 'Invalid upload ticket'});
                return false;
            }
        } else if (!(await AssetUploadRoutes.canUploadGeneralAsset(req))) {
            await cleanup();
            res.status(403).json({error: 'permission denied for asset'});
            return false;
        }
        return true;
    }

    private async storeUpload(
        req: express.Request,
        res: express.Response,
        file: UploadedFile,
        cleanup: () => Promise<void>
    ): Promise<void> {
        if (!req.user) {
            await cleanup();
            res.status(401).json({error: 'unauthorized'});
            return;
        }
        if (!file) {
            res.status(400).json({error: 'no file in "file" form field'});
            return;
        }
        const organizationId = req.user.organizationId;
        if (!organizationId) {
            await cleanup();
            res.status(403).json({error: 'no organization'});
            return;
        }
        const contentType = (file.mimetype || '').toLowerCase();
        if (!AssetStorage.ALLOWED_MIME.has(contentType)) {
            await cleanup();
            res.status(400).json({
                error: `unsupported content type "${contentType}" — accepted: ${[...AssetStorage.ALLOWED_MIME].join(', ')}`
            });
            return;
        }
        if (!(await this.passesUploadGate(req, req.user, res, cleanup))) return;
        const label = String(req.body?.label ?? '').trim() || null;
        const context = String(req.body?.context ?? '').trim() || undefined;
        const bytes = await fs.readFile(file.path);
        const asset = await this.assetUpload.uploadAsset({
            organizationId,
            uploadedBy: req.user.username,
            contentType,
            bytes,
            label,
            context
        });
        res.json(asset);
    }

    private async handleGet(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        if (!req.user) {
            res.status(401).json({error: 'unauthorized'});
            return;
        }
        const organizationId = req.user.organizationId;
        if (!organizationId) {
            res.status(403).json({error: 'no organization'});
            return;
        }
        const asset = await getAssetById(organizationId, String(req.params.id));
        if (!asset) {
            res.status(404).json({error: 'asset not found'});
            return;
        }
        const disk = resolveAssetDiskPath(asset.file_path);
        if (!disk) {
            res.status(500).json({error: 'asset path invalid'});
            return;
        }
        res.setHeader('Content-Type', asset.content_type);
        // Tenant-private bytes: a shared cache must never serve them to another user.
        res.setHeader('Cache-Control', 'private, max-age=300, must-revalidate');
        res.vary('Cookie');
        res.vary('Authorization');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (isActiveContentType(asset.content_type)) {
            applyInertContentHeaders(res, {frameAncestors: "'self'"});
        }
        sendFileByName(res, disk);
    }

    private static isVisualAssetResourceKind(
        value: string
    ): value is VisualAssetResourceKind {
        return AssetUploadRoutes.VISUAL_ASSET_RESOURCE_KINDS.has(
            value as VisualAssetResourceKind
        );
    }

    private static parseVisualAssetTicketPayload(
        body: Record<string, unknown>
    ): VisualAssetTicketPayload | null {
        const resourceKind = formText(body.resourceKind);
        const resourceId = formText(body.resourceId);
        if (!AssetUploadRoutes.isVisualAssetResourceKind(resourceKind))
            return null;
        if (!resourceId) return null;
        return {resourceKind, resourceId};
    }

    private static async consumeVisualAssetTicket(input: {
        body: Record<string, unknown>;
        user: UploadTicketUser;
    }): Promise<boolean> {
        const payload = AssetUploadRoutes.parseVisualAssetTicketPayload(
            input.body
        );
        if (!payload) return false;
        return Boolean(
            await consumeUploadTicket({
                token: input.body.ticket,
                kind: 'visual_asset',
                user: input.user,
                payload
            })
        );
    }

    private static async canUploadGeneralAsset(
        req: express.Request
    ): Promise<boolean> {
        if (!req.user) return false;
        const sender = await senderFromUser(req.user, {sourceIp: req.ip});
        return identityAccess.isComponentPermissionAllowed(
            await identityAccess.canPerformComponentOperationAsync(
                sender,
                'devices',
                'update'
            )
        );
    }
}
