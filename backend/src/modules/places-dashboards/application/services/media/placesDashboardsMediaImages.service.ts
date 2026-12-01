import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {appendUploadAssetToken} from '@platform/web/services/webUploadAssetTokens.service';

import {mediaAssetUserFromSender} from '../../utils/placesDashboardsMediaImages.util';
import {
    listBackgrounds,
    listReportImages,
    MediaAssetLibrary
} from '../mediaAssetLibrary';
import {
    issueUploadTicket,
    uploadTicketResponse,
    uploadTicketUserFromSender
} from '../uploadTickets';

import type {Caller} from '@platform/rpc/Caller';
import type {MediaImageList} from '../../types/placesDashboardsMediaAssetLibrary.types';

/** The shared background and report images: signed lists, upload tickets, delete and assign. */
/** What PlacesDashboardsMediaImagesService offers its takers. */
interface PlacesDashboardsMediaImagesServiceContract
    extends Pick<
        PlacesDashboardsMediaImagesService,
        | 'listBackgrounds'
        | 'listReportImages'
        | 'createUploadTicket'
        | 'deleteBackground'
        | 'assignReportImage'
    > {}

@Injectable()
export class PlacesDashboardsMediaImagesService
    implements PlacesDashboardsMediaImagesServiceContract
{
    public constructor(private readonly mediaAssets: MediaAssetLibrary) {}

    /** The backgrounds, with signed links. */
    public async listBackgrounds(sender: Caller) {
        const list = await listBackgrounds(mediaAssetUserFromSender(sender));
        return PlacesDashboardsMediaImagesService.signMediaImageList(
            'background',
            list
        );
    }

    /** The report images, with signed links. */
    public async listReportImages(sender: Caller) {
        const list = await listReportImages(mediaAssetUserFromSender(sender));
        return PlacesDashboardsMediaImagesService.signMediaImageList(
            'reportImage',
            list
        );
    }

    /** A ticket for uploading a background or a report image. */
    public async createUploadTicket(
        kind: 'background' | 'report_image',
        sender: Caller
    ) {
        return uploadTicketResponse(
            await issueUploadTicket({
                kind,
                user: uploadTicketUserFromSender(sender)
            })
        );
    }

    /** Removes the stored background file for the sender's organization. */
    public deleteBackground(sender: Caller, fileName: string) {
        return this.mediaAssets.deleteBackground(
            mediaAssetUserFromSender(sender),
            fileName
        );
    }

    /** Gives a report image to an organization. */
    public assignReportImage(
        sender: Caller,
        isPlatformAdmin: boolean,
        fileName: string,
        organizationId: string
    ) {
        return this.mediaAssets.assignReportImage(
            {
                ...mediaAssetUserFromSender(sender),
                isPlatformAdmin
            },
            fileName,
            organizationId
        );
    }

    // displays[] is the FHD variant the settings page paints, so it is signed and returned too
    private static signMediaImageList(
        kind: 'background' | 'reportImage',
        list: MediaImageList
    ): MediaImageList {
        const ttlSec = tuning.upload.assetUrlTtlSec;
        const sign = (file: string) =>
            appendUploadAssetToken(kind, file, ttlSec);
        return {
            thumbnails: list.thumbnails.map(sign),
            displays: list.displays.map(sign),
            originals: list.originals.map(sign)
        };
    }
}
