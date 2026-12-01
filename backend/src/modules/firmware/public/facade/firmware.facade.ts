import {Injectable} from '@nestjs/common';

import {FirmwareOrganizationPurgeService} from '../../application/services/firmwareOrganizationPurge.service';
import {FirmwareTemporaryFilesService} from '../../application/services/firmwareTemporaryFiles.service';
import {FirmwareUploadService} from '../../application/services/firmwareUpload.service';

import type {
    FirmwareApi,
    FirmwareFileDownloads,
    FirmwareOrganizationPurge,
    FirmwareUploadHandler
} from '../types/firmware.types';

/** What app and the other modules call on firmware. */
@Injectable()
export class FirmwareFacade implements FirmwareApi {
    public constructor(
        private readonly temporaryFiles: FirmwareTemporaryFilesService,
        private readonly uploads: FirmwareUploadService,
        private readonly purge: FirmwareOrganizationPurgeService
    ) {}

    /** File transfer's handler for the 'firmware' upload kind. */
    public uploadHandler(): FirmwareUploadHandler {
        return this.uploads;
    }

    /** The HTTP firmware-file route's token lookup. */
    public fileDownloads(): FirmwareFileDownloads {
        return this.temporaryFiles;
    }

    /** A closed tenant's temporary images (organization deletion). */
    public purgeOrganizationTemporaryFirmware(
        input: FirmwareOrganizationPurge
    ): Promise<{filePaths: string[]}> {
        return this.purge.purge(input);
    }
}
