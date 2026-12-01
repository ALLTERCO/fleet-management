// Multipart upload; the caller must hold locations:update on the target locationId

import fs from 'node:fs/promises';

import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {envInt} from '@platform/config/envReader';
import {queryRows} from '@platform/database/PostgresProvider';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';
import {
    createUploadMulter,
    requireUploadCaller,
    singleUpload
} from '@platform/web/utils/webUploadMiddleware.util';
import express from 'express';

import {isPlanConversionError} from '../../floorPlanPdf';
import {FloorPlanUpload} from '../../floorPlanUpload';
import {processFloorPlanUpload} from '../../uploads/fileTransfer';
import {consumeUploadTicket} from '../../uploadTickets';

import type {user_t} from '@platform/rpc/types';

type Cleanup = () => Promise<void>;

/** The floor plan upload router that WebRoutes mounts. */
interface FloorPlanUploadRouterSource {
    readonly router: express.Router;
}

/** The floor plan upload route; WebRoutes mounts the router under /api/uploads behind isLoggedIn. */
@Injectable()
export class FloorPlanUploadRoutes implements FloorPlanUploadRouterSource {
    private static readonly MAX_FILE_BYTES = envInt(
        'FM_FLOOR_PLAN_MAX_BYTES',
        5 * 1024 * 1024,
        1024
    );

    private readonly logger = getLogger('floor-plan-upload');

    public readonly router: express.Router;

    public constructor(private readonly floorPlanUpload: FloorPlanUpload) {
        const router = express.Router();

        const upload = createUploadMulter(FloorPlanUploadRoutes.MAX_FILE_BYTES);

        router.post(
            '/floor-plan',
            httpRouteLimit({
                name: 'floor-plan-upload',
                capacityPerMin: tuning.http.rateLimitMediaUploadPerMin
            }),
            requireUploadCaller({organization: false}),
            singleUpload(upload, 'file'),
            (req, res) => this.handleUpload(req, res)
        );

        this.router = router;
    }

    private async handleUpload(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const file = req.file;
        const cleanup = async () => {
            if (file)
                await bestEffort(
                    'unlink.floor-plan-upload-temp',
                    fs.unlink(file.path)
                );
        };

        try {
            if (!req.user) {
                await cleanup();
                res.status(401).json({error: 'unauthorized'});
                return;
            }
            if (!file) {
                res.status(400).json({error: 'no file in "file" form field'});
                return;
            }
            await this.storeUpload(req, res, req.user, file, cleanup);
        } catch (err) {
            this.respondFailure(req, res, err);
        } finally {
            await cleanup();
        }
    }

    private async storeUpload(
        req: express.Request,
        res: express.Response,
        user: user_t,
        file: Express.Multer.File,
        cleanup: Cleanup
    ): Promise<void> {
        const parsed = await this.parseUploadFields(req, res, file, cleanup);
        if (!parsed) return;
        const {locationId, contentType} = parsed;

        // Guard tenant and permission checks before ticket consumption.
        if (await this.rejectsLocation(req, res, user, locationId, cleanup)) {
            return;
        }

        if (!(await this.consumesTicket(req, user, locationId))) {
            await cleanup();
            res.status(403).json({error: 'Invalid upload ticket'});
            return;
        }

        const saved = await processFloorPlanUpload(
            {
                filePath: file.path,
                locationId,
                contentType
            },
            this.floorPlanUpload
        );

        res.json({
            url: saved.url,
            widthPx: saved.widthPx,
            heightPx: saved.heightPx,
            sizeBytes: saved.sizeBytes,
            sha256: saved.sha256
        });
    }

    // Reads and checks the form fields; answers 400 and returns null when one is bad.
    private async parseUploadFields(
        req: express.Request,
        res: express.Response,
        file: Express.Multer.File,
        cleanup: Cleanup
    ): Promise<{locationId: number; contentType: string} | null> {
        const locationIdRaw = String(req.body?.locationId ?? '').trim();
        if (!/^[1-9]\d*$/.test(locationIdRaw)) {
            await cleanup();
            res.status(400).json({error: 'locationId is required'});
            return null;
        }
        const locationId = Number.parseInt(locationIdRaw, 10);

        const contentType = (file.mimetype || '').toLowerCase();
        if (!FloorPlanUpload.ALLOWED_MIME.has(contentType)) {
            await cleanup();
            res.status(400).json({
                error: `unsupported content type "${contentType}" — accepted: ${[...FloorPlanUpload.ALLOWED_MIME].join(', ')}`
            });
            return null;
        }
        return {locationId, contentType};
    }

    private async consumesTicket(
        req: express.Request,
        user: user_t,
        locationId: number
    ): Promise<boolean> {
        const ticket = await consumeUploadTicket({
            token: req.body?.ticket ?? req.query?.ticket,
            kind: 'floor_plan',
            user,
            payload: {locationId}
        });
        return ticket !== null;
    }

    /** Answers 403 and returns true when the caller may not update the location. */
    private async rejectsLocation(
        req: express.Request,
        res: express.Response,
        user: user_t,
        locationId: number,
        cleanup: Cleanup
    ): Promise<boolean> {
        if (user.organizationId) {
            const owns = await queryRows<{id: number}>(
                'SELECT id FROM organization.locations WHERE id = $1 AND organization_id = $2 LIMIT 1',
                [locationId, user.organizationId]
            );
            if (owns.length === 0) {
                await cleanup();
                this.logger.warn(
                    'floor-plan upload cross-org rejection user=%s locationId=%d',
                    user.username,
                    locationId
                );
                res.status(403).json({
                    error: 'permission denied for location'
                });
                return true;
            }
        }

        const sender = await senderFromUser(user, {sourceIp: req.ip});
        const allowed = identityAccess.isComponentPermissionAllowed(
            await identityAccess.canPerformComponentOperationAsync(
                sender,
                'locations',
                'update',
                locationId
            )
        );
        if (!allowed) {
            await cleanup();
            this.logger.warn(
                'floor-plan upload denied user=%s locationId=%d',
                user.username,
                locationId
            );
            res.status(403).json({
                error: 'permission denied for location'
            });
            return true;
        }
        return false;
    }

    private respondFailure(
        req: express.Request,
        res: express.Response,
        err: unknown
    ): void {
        this.logger.warn(
            'floor-plan upload failed user=%s err=%s',
            req.user?.username ?? '?',
            err instanceof Error ? err.message : String(err)
        );
        // Each conversion failure gets its own message, not a generic 500; no fs detail leaks
        if (isPlanConversionError(err)) {
            res.status(
                err.code === 'converter_unavailable'
                    ? 501
                    : err.code === 'converted_too_large'
                      ? 413
                      : 422
            ).json({error: err.message, code: err.code});
            return;
        }
        // Generic message — raw err can carry fs paths / internal detail.
        res.status(500).json({error: 'upload failed'});
    }
}
