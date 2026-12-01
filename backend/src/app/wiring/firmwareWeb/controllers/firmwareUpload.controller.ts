import * as fsAsync from 'node:fs/promises';
import * as path from 'node:path';

import {logRpc} from '@modules/audit/public/audit.bridge';
import {PlacesDashboardsFacade} from '@modules/places-dashboards/public/facade/placesDashboards.facade';
import {Controller, HttpCode, Post, Req, Res} from '@nestjs/common';
import {bestEffort} from '@platform/shared/services/fireAndForget';
import {getLogger} from '@platform/shared/services/logging/logger';

import {FirmwareFacade} from '../../../../modules/firmware/public/facade/firmware.facade';

import type {FileTransferOptions} from '@contracts/fileTransfer';
import type express from 'express';
import type {FirmwareUploadHandler} from '../../../../modules/firmware/public/types/firmware.types';

type Retention = 'library' | 'temporary';

/** POST /media/uploadFirmwareFile. The web module puts the platform-admin check, rate limit and multipart step ahead of it. */
@Controller('media')
export class FirmwareUploadController {
    private readonly uploads: FirmwareUploadHandler;

    public constructor(
        firmware: FirmwareFacade,
        private readonly tickets: PlacesDashboardsFacade
    ) {
        this.uploads = firmware.uploadHandler();
    }

    // Nest answers a POST with 201 unless told otherwise; the route has always answered 200.
    @Post('uploadFirmwareFile')
    @HttpCode(200)
    public upload(
        @Req() req: express.Request,
        @Res() res: express.Response
    ): Promise<void> {
        return this.handleFirmwareUpload(req, res);
    }

    // Every attempt writes one audit row and removes the temporary upload.
    private async handleFirmwareUpload(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const file = req.file;
        let success = false;
        const retention: Retention =
            req.body?.retention === 'library' ? 'library' : 'temporary';
        try {
            const stored = await this.storeFirmwareUpload(req, res, retention);
            if (!stored) return;
            success = true;
            res.json({success: true, ...stored.result});
        } catch (err) {
            getLogger('web').error('Firmware file upload failed', {err});
            res.status(500).json({error: 'Failed to store firmware file'});
        } finally {
            await logRpc({
                method: 'Firmware.Upload',
                username: req.user?.username,
                actorUserId: req.user?.userId,
                organizationId: req.user?.organizationId,
                providerSupport: req.user?.isPlatformAdmin,
                agentKeyId: req.user?.credentialId,
                ipAddress: req.ip,
                success,
                params: {sizeBytes: file?.size ?? 0, retention}
            });
            if (file) {
                await bestEffort(
                    'unlink.firmware-upload-temp',
                    fsAsync.unlink(file.path)
                );
            }
        }
    }

    // Answers a refused upload itself and returns undefined; otherwise the stored result.
    private async storeFirmwareUpload(
        req: express.Request,
        res: express.Response,
        retention: Retention
    ): Promise<{result: Record<string, unknown>} | undefined> {
        const file = req.file;
        if (!file) {
            res.status(400).json({error: 'No firmware file uploaded'});
            return undefined;
        }
        const originalName = path.basename(file.originalname);
        const ext = path.extname(originalName).toLowerCase();
        if (!['.zip', '.bin', '.ota', '.sfu', '.swu'].includes(ext)) {
            res.status(400).json({error: 'Unsupported firmware file type'});
            return undefined;
        }
        if (
            !(await this.tickets.consumeUploadTicket({
                token: req.body?.ticket ?? req.query?.ticket,
                kind: 'firmware',
                user: req.user
            }))
        ) {
            res.status(403).json({error: 'Invalid upload ticket'});
            return undefined;
        }

        const result = await this.uploads.processUpload({
            tempPath: file.path,
            originalName,
            sizeBytes: file.size,
            uploadedBy: req.user?.username || 'unknown',
            options: this.uploadOptions(req, retention)
        });
        return {result};
    }

    private uploadOptions(
        req: express.Request,
        retention: Retention
    ): FileTransferOptions {
        return {
            retention,
            name: req.body?.name,
            app: req.body?.app,
            model: req.body?.model,
            ver: req.body?.ver,
            fwId: req.body?.fwId,
            channel:
                req.body?.channel === 'stable' ||
                req.body?.channel === 'beta' ||
                req.body?.channel === 'custom'
                    ? req.body.channel
                    : undefined,
            tags: req.body?.tags
        };
    }
}
