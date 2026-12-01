import * as fsAsync from 'node:fs/promises';
import * as path from 'node:path';

import {httpStatusFor} from '@contracts/errors';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {PlacesDashboardsFacade} from '@modules/places-dashboards/public/facade/placesDashboards.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import RpcError from '@platform/rpc/types/RpcError';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';
import {
    createUploadMulter,
    singleUpload
} from '@platform/web/utils/webUploadMiddleware.util';
import express from 'express';

/** The backup import router that WebRoutes mounts. */
interface BackupImportContract {
    readonly router: express.Router;
}

/** The backup import upload route; WebRoutes mounts the router under /media. */
@Injectable()
export class BackupImport implements BackupImportContract {
    public readonly router: express.Router;
    private readonly logger = getLogger('web');
    // Size cap is enforced here and again in the strict parser, so an oversized upload is dropped early.
    private readonly uploadBackupFile = createUploadMulter(
        tuning.backup.importMaxBytes
    );

    public constructor(
        private readonly guards: IdentityAccessWebGuards,
        private readonly placesDashboards: PlacesDashboardsFacade
    ) {
        const router = express.Router();
        // Chain mirrors the firmware route: permission gate, rate limit, multipart, handler (devices:update).
        router.post(
            '/importBackup',
            this.guards.requiresAnyPermission('devices:update'),
            httpRouteLimit({
                name: 'backup-import',
                capacityPerMin: tuning.http.rateLimitBackupImportPerMin
            }),
            singleUpload(this.uploadBackupFile, 'backup'),
            (req, res) => this.handleImport(req, res)
        );
        this.router = router;
    }

    private async handleImport(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const file = req.file;
        if (!file) {
            res.status(400).json({error: 'No backup file uploaded'});
            return;
        }
        const originalName = path.basename(file.originalname);
        const ext = path.extname(originalName).toLowerCase();
        if (ext !== '.zip') {
            await bestEffort(
                'unlink.backup-import-temp',
                fsAsync.unlink(file.path)
            );
            res.status(400).json({error: 'Backup file must be a .zip archive'});
            return;
        }

        try {
            if (!req.user) {
                res.status(401).json({error: 'Authentication required'});
                return;
            }
            const backup =
                await this.placesDashboards.processBackupImportUpload({
                    filePath: file.path,
                    organizationId: req.user.organizationId ?? null,
                    sender: await senderFromUser(req.user, {sourceIp: req.ip}),
                    requestedName: req.body?.name,
                    originalFileName: originalName
                });
            res.json({success: true, backup});
        } catch (err) {
            this.respondWithError(res, err);
        } finally {
            // The stored copy is written by importBackup; the temp upload is always removed.
            await bestEffort(
                'unlink.backup-import-temp',
                fsAsync.unlink(file.path)
            );
        }
    }

    private respondWithError(res: express.Response, err: unknown): void {
        if (err instanceof RpcError) {
            // Strict validation rejection — surface the stable code/reason.
            const details = err.data?.details as {reason?: string} | undefined;
            res.status(httpStatusFor(err.code)).json({
                error: err.message,
                code: err.code,
                ...(details?.reason ? {reason: details.reason} : {})
            });
            return;
        }
        this.logger.error('Backup import failed', {err});
        res.status(500).json({error: 'Failed to import backup'});
    }
}
