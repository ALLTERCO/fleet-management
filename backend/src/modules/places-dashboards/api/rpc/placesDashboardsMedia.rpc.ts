import {MEDIA_DESCRIBE} from '@contracts/media';
import {
    MediaBackgroundDeleteParamsSchemaDto,
    MediaDeleteParamsSchemaDto,
    MediaListParamsSchemaDto,
    MediaPlayerPlayAudioClipParamsSchemaDto,
    MediaPlayerPlayRingtoneParamsSchemaDto,
    MediaPlayerWithIdParamsSchemaDto,
    MediaPutMediaParamsSchemaDto,
    MediaRadioListFavouritesParamsSchemaDto,
    MediaRadioPlayFavouriteParamsSchemaDto,
    MediaReloadParamsSchemaDto,
    MediaReportImageAssignParamsSchemaDto,
    MediaSetVolumeParamsSchemaDto,
    MediaShellyOnlyParamsSchemaDto
} from '@contracts/media.params.dto';
import {EMPTY_PARAMS_SCHEMA} from '@contracts/upload';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import RpcError from '@platform/rpc/types/RpcError';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {PlacesDashboardsMediaDeviceService} from '../../application/services/media/placesDashboardsMediaDevice.service';
import {PlacesDashboardsMediaImagesService} from '../../application/services/media/placesDashboardsMediaImages.service';
import {
    MediaAssetNotFoundError,
    MediaAssetPermissionError,
    MediaAssetValidationError
} from '../../application/services/mediaAssetLibrary';
import {MEDIA_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** media.* RPC methods: check the call, hand the work to the media services. */
@RpcController({name: MEDIA_RPC.namespace})
export class PlacesDashboardsMediaRpc {
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly mediaImages: PlacesDashboardsMediaImagesService,
        private readonly mediaDevice: PlacesDashboardsMediaDeviceService
    ) {}

    private static mediaAssetErrorToRpc(err: unknown): RpcError {
        if (err instanceof MediaAssetValidationError) {
            return RpcError.InvalidParams(err.message);
        }
        if (err instanceof MediaAssetPermissionError) {
            return RpcError.Unauthorized();
        }
        if (err instanceof MediaAssetNotFoundError) {
            return RpcError.NotFound('background');
        }
        return RpcError.OperationFailed('media asset operation', err);
    }

    @NoRecord()
    @RpcMethod(MEDIA_RPC.method.Describe)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public describe(): DescribeOutput {
        return MEDIA_DESCRIBE;
    }

    @NoRecord()
    @RpcMethod(MEDIA_RPC.method.BackgroundList)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.viewSharedMedia)
    public async backgroundList(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            EMPTY_PARAMS_SCHEMA
        );
        return this.mediaImages.listBackgrounds(sender);
    }

    @NoRecord()
    @RpcMethod(MEDIA_RPC.method.BackgroundCreateUploadTicket)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.manageSharedMedia)
    public async backgroundCreateUploadTicket(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            EMPTY_PARAMS_SCHEMA
        );
        return this.mediaImages.createUploadTicket('background', sender);
    }

    @RpcMethod(MEDIA_RPC.method.BackgroundDelete, {
        params: MediaBackgroundDeleteParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.manageSharedMedia)
    public async backgroundDelete(
        p: MediaBackgroundDeleteParamsSchemaDto,
        sender: Caller
    ) {
        try {
            return await this.mediaImages.deleteBackground(sender, p.fileName);
        } catch (err) {
            throw PlacesDashboardsMediaRpc.mediaAssetErrorToRpc(err);
        }
    }

    @NoRecord()
    @RpcMethod(MEDIA_RPC.method.ReportImageList)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.viewSharedMedia)
    public async reportImageList(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            EMPTY_PARAMS_SCHEMA
        );
        return this.mediaImages.listReportImages(sender);
    }

    @RpcMethod(MEDIA_RPC.method.ReportImageAssign, {
        params: MediaReportImageAssignParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.crossOrganization)
    public async reportImageAssign(
        p: MediaReportImageAssignParamsSchemaDto,
        sender: Caller
    ) {
        try {
            return await this.mediaImages.assignReportImage(
                sender,
                this.identityAccess.canCrossOrganizationBoundary(sender),
                p.fileName,
                p.organizationId
            );
        } catch (err) {
            throw PlacesDashboardsMediaRpc.mediaAssetErrorToRpc(err);
        }
    }

    @NoRecord()
    @RpcMethod(MEDIA_RPC.method.ReportImageCreateUploadTicket)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.manageSharedMedia)
    public async reportImageCreateUploadTicket(
        params: unknown,
        sender: Caller
    ) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            EMPTY_PARAMS_SCHEMA
        );
        return this.mediaImages.createUploadTicket('report_image', sender);
    }

    @RpcMethod(MEDIA_RPC.method.GetConfig, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevice)
    public async rpcGetConfig(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.GetConfig',
            'Media.GetConfig',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.GetStatus, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevice)
    public async rpcGetStatus(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.GetStatus',
            'Media.GetStatus',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.SetVolume, {
        params: MediaSetVolumeParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async setVolume(v: MediaSetVolumeParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.SetVolume',
            'Media.SetVolume',
            {volume: v.volume}
        );
    }

    @RpcMethod(MEDIA_RPC.method.IncreaseVolume, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async increaseVolume(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.IncreaseVolume',
            'Media.IncreaseVolume',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.DecreaseVolume, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async decreaseVolume(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.DecreaseVolume',
            'Media.DecreaseVolume',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPlay, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async play(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.Play',
            'Media.MediaPlayer.Play',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPause, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async pause(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.Pause',
            'Media.MediaPlayer.Pause',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPlayOrPause, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async playOrPause(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.PlayOrPause',
            'Media.MediaPlayer.PlayOrPause',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerStop, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async stop(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.Stop',
            'Media.MediaPlayer.Stop',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerNext, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async next(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.Next',
            'Media.MediaPlayer.Next',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPrevious, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async previous(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.Previous',
            'Media.MediaPlayer.Previous',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.ListAudioAlbums, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevice)
    public async listAudioAlbums(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.ListAudioAlbums',
            'Media.ListAudioAlbums',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.ListAudioArtists, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevice)
    public async listAudioArtists(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.ListAudioArtists',
            'Media.ListAudioArtists',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.RadioStop, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async radioStop(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Radio.Stop',
            'Media.Radio.Stop',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.RadioPlayNextFavourite, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async radioNext(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Radio.PlayNextFavourite',
            'Media.Radio.PlayNextFavourite',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.RadioPlayPreviousFavourite, {
        params: MediaShellyOnlyParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async radioPrevious(v: MediaShellyOnlyParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Radio.PlayPreviousFavourite',
            'Media.Radio.PlayPreviousFavourite',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PutMedia, {
        params: MediaPutMediaParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDevice)
    public async putMedia(v: MediaPutMediaParamsSchemaDto) {
        const payload: Record<string, unknown> = {filename: v.filename};
        if (v.data !== undefined) payload.data = v.data;
        if (v.offset !== undefined) payload.offset = v.offset;
        if (v.last !== undefined) payload.last = v.last;
        return this.mediaDevice.send(
            v.shellyID,
            'Media.PutMedia',
            'Media.PutMedia',
            payload
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPlayAlert, {
        params: MediaPlayerWithIdParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async playAlert(v: MediaPlayerWithIdParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.PlayAlert',
            'Media.MediaPlayer.PlayAlert',
            {id: v.id}
        );
    }

    @RpcMethod(MEDIA_RPC.method.RadioPlayFavourite, {
        params: MediaRadioPlayFavouriteParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async playFavourite(v: MediaRadioPlayFavouriteParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Radio.PlayFavourite',
            'Media.Radio.PlayFavourite',
            {id: v.id}
        );
    }

    @RpcMethod(MEDIA_RPC.method.RadioListFavourites, {
        params: MediaRadioListFavouritesParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevice)
    public async listFavourites(v: MediaRadioListFavouritesParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Radio.ListFavourites',
            'Media.Radio.ListFavourites',
            {}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPlayRingtone, {
        params: MediaPlayerPlayRingtoneParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async playRingtone(v: MediaPlayerPlayRingtoneParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.PlayRingtone',
            'Media.MediaPlayer.PlayRingtone',
            {id: v.id}
        );
    }

    @RpcMethod(MEDIA_RPC.method.PlayerPlayAudioClip, {
        params: MediaPlayerPlayAudioClipParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async playAudioClip(v: MediaPlayerPlayAudioClipParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Player.PlayAudioClip',
            'Media.MediaPlayer.PlayAudioClip',
            {id: v.id}
        );
    }

    @RpcMethod(MEDIA_RPC.method.Delete, {
        params: MediaDeleteParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDevice)
    public async deleteMedia(v: MediaDeleteParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Delete',
            'Media.Delete',
            {id: v.id}
        );
    }

    @RpcMethod(MEDIA_RPC.method.Reload, {
        params: MediaReloadParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.executeDevice)
    public async reload(v: MediaReloadParamsSchemaDto) {
        const payload: Record<string, unknown> = {};
        if (v.name !== undefined) payload.name = v.name;
        return this.mediaDevice.send(
            v.shellyID,
            'Media.Reload',
            'Media.Reload',
            payload
        );
    }

    @RpcMethod(MEDIA_RPC.method.List, {
        params: MediaListParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDevice)
    public async list(v: MediaListParamsSchemaDto) {
        return this.mediaDevice.send(
            v.shellyID,
            'Media.List',
            'Media.List',
            {}
        );
    }
}
