import {Controller, Get, Req, Res} from '@nestjs/common';
import {paramStr} from '@platform/web/utils/webParams.util';
import {sendFileByName} from '@platform/web/utils/webSendFileByName.util';

import {FirmwareFacade} from '../../../../modules/firmware/public/facade/firmware.facade';

import type express from 'express';
import type {FirmwareFileDownloads} from '../../../../modules/firmware/public/types/firmware.types';

/** GET /media/firmware-file/:token: sends the staged firmware file the token was issued for. The web module rate-limits it. */
@Controller('media/firmware-file')
export class FirmwareFileDownloadController {
    private readonly files: FirmwareFileDownloads;

    public constructor(firmware: FirmwareFacade) {
        this.files = firmware.fileDownloads();
    }

    // Unauthenticated on purpose: the random token is the grant; a store outage is a 503, never a false 404.
    @Get(':token')
    public async download(
        @Req() req: express.Request,
        @Res() res: express.Response
    ): Promise<void> {
        let file: Awaited<ReturnType<FirmwareFileDownloads['load']>>;
        try {
            this.files.cleanupExpired();
            file = await this.files.load(paramStr(req.params.token));
        } catch {
            res.status(503).json({error: 'Firmware download unavailable'});
            return;
        }
        if (!file) {
            res.status(404).json({
                error: 'Firmware file not found or expired'
            });
            return;
        }

        res.setHeader('Cache-Control', 'no-store');
        const safeFileName = (file.fileName || 'firmware.bin').replace(
            /[^a-zA-Z0-9._-]/g,
            '_'
        );
        res.setHeader(
            'Content-Disposition',
            `inline; filename="${safeFileName}"`
        );
        sendFileByName(res, file.filePath);
    }
}
