import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    CAMERA_DESCRIBE,
    CAMERA_PLAY_SOUND_PARAMS_SCHEMA,
    CAMERA_SET_PARAMS_SCHEMA,
    CAMERA_STREAMER_ANSWER_PARAMS_SCHEMA,
    CAMERA_STREAMER_OFFER_PARAMS_SCHEMA,
    type CameraPlaySoundParams,
    type CameraSetParams,
    type CameraStreamerAnswerParams,
    type CameraStreamerOfferParams
} from '../../../../../types/api/camera';
import {
    CameraAddZoneSchemaDto,
    CameraCaptureImageSchemaDto,
    CameraDeleteZoneSchemaDto,
    CameraGetCapabilitiesSchemaDto,
    CameraGetConfigParamsSchemaDto,
    CameraGetStatusParamsSchemaDto,
    CameraSetConfigSchemaDto,
    CameraStartRecordingSchemaDto,
    CameraStopRecordingSchemaDto,
    CameraStorageDeleteSchemaDto,
    CameraStorageEjectSchemaDto,
    CameraStorageFormatSchemaDto,
    CameraStorageGetConfigSchemaDto,
    CameraStorageGetStatusParamsSchemaDto,
    CameraStorageListSchemaDto,
    CameraStorageSetConfigSchemaDto,
    CameraStreamerGetAnswerParamsSchemaDto,
    CameraStreamerSetStreamSourceParamsSchemaDto,
    CameraStreamerStopParamsSchemaDto,
    CameraZoneGetConfigParamsSchemaDto,
    CameraZoneGetStatusParamsSchemaDto,
    CameraZoneSetConfigSchemaDto
} from '../../../../../types/api/camera.params.dto';
import {DevicesFacade} from '../../../../devices/public/facade/devices.facade';

import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

@Injectable()
export default class CameraComponent extends Component {
    constructor(private readonly devices: DevicesFacade) {
        super('camera', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return CAMERA_DESCRIBE;
    }

    private async callDevice<T>(
        shellyID: string,
        method: string,
        params: Record<string, unknown>
    ): Promise<T> {
        const device = this.devices.getDevice(shellyID);
        if (!device) throw RpcError.DeviceNotFound();
        try {
            return (await device.sendRPC(method, params)) as T;
        } catch (err: unknown) {
            throw RpcError.DeviceFailed(method, err, shellyID);
        }
    }

    @Component.Expose('SetConfig', {params: CameraSetConfigSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async cameraSetConfig(v: CameraSetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'Camera.SetConfig', {
            id: v.id,
            config: v.config
        });
    }

    @Component.Expose('Set')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async cameraSet(params: unknown) {
        const v = validateOrThrow<CameraSetParams>(
            params,
            CAMERA_SET_PARAMS_SCHEMA
        );
        const payload: Record<string, unknown> = {id: v.id};
        if (v.arm !== undefined) payload.arm = v.arm;
        if (v.privacy !== undefined) payload.privacy = v.privacy;
        return this.callDevice(v.shellyID, 'Camera.Set', payload);
    }

    @Component.Expose('PlaySound')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async playSound(params: unknown) {
        const v = validateOrThrow<CameraPlaySoundParams>(
            params,
            CAMERA_PLAY_SOUND_PARAMS_SCHEMA
        );
        const payload: Record<string, unknown> = {id: v.id};
        if (v.sound !== undefined) payload.sound = v.sound;
        if (v.file !== undefined) payload.file = v.file;
        return this.callDevice(v.shellyID, 'Camera.PlaySound', payload);
    }

    @Component.Expose('Streamer.GetAnswer', {
        params: CameraStreamerGetAnswerParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async streamerGetAnswer(v: CameraStreamerGetAnswerParamsSchemaDto) {
        const payload: Record<string, unknown> = {
            sdp: v.sdp,
            ice_servers: v.ice_servers
        };
        if (v.stream_id !== undefined) payload.stream_id = v.stream_id;
        if (v.session_id !== undefined) payload.session_id = v.session_id;
        return this.callDevice(v.shellyID, 'Streamer.GetAnswer', payload);
    }

    @Component.Expose('GetConfig', {params: CameraGetConfigParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetConfig(v: CameraGetConfigParamsSchemaDto) {
        return this.callDevice(v.shellyID, 'Camera.GetConfig', {id: v.id});
    }

    @Component.Expose('GetStatus', {params: CameraGetStatusParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcGetStatus(v: CameraGetStatusParamsSchemaDto) {
        return this.callDevice(v.shellyID, 'Camera.GetStatus', {id: v.id});
    }

    @Component.Expose('Zone.GetConfig', {
        params: CameraZoneGetConfigParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async zoneGetConfig(v: CameraZoneGetConfigParamsSchemaDto) {
        return this.callDevice(v.shellyID, 'CameraZone.GetConfig', {id: v.id});
    }

    @Component.Expose('Zone.GetStatus', {
        params: CameraZoneGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async zoneGetStatus(v: CameraZoneGetStatusParamsSchemaDto) {
        return this.callDevice(v.shellyID, 'CameraZone.GetStatus', {id: v.id});
    }

    @Component.Expose('Storage.GetStatus', {
        params: CameraStorageGetStatusParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async storageGetStatus(v: CameraStorageGetStatusParamsSchemaDto) {
        return this.callDevice(v.shellyID, 'Storage.GetStatus', {
            id: v.id ?? 0
        });
    }

    @Component.Expose('GetCapabilities', {
        params: CameraGetCapabilitiesSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async getCapabilities(v: CameraGetCapabilitiesSchemaDto) {
        return this.callDevice(v.shellyID, 'Camera.GetCapabilities', {
            id: v.id
        });
    }

    @Component.Expose('CaptureImage', {params: CameraCaptureImageSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async captureImage(v: CameraCaptureImageSchemaDto) {
        const p: Record<string, unknown> = {id: v.id};
        if (v.stream !== undefined) p.stream = v.stream;
        return this.callDevice(v.shellyID, 'Camera.CaptureImage', p);
    }

    @Component.Expose('StartRecording', {params: CameraStartRecordingSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async startRecording(v: CameraStartRecordingSchemaDto) {
        return this.callDevice(v.shellyID, 'Camera.StartRecording', {
            id: v.id,
            duration: v.duration,
            stream: v.stream
        });
    }

    @Component.Expose('StopRecording', {params: CameraStopRecordingSchemaDto})
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async stopRecording(v: CameraStopRecordingSchemaDto) {
        const p: Record<string, unknown> = {id: v.id};
        if (v.rec_id !== undefined) p.rec_id = v.rec_id;
        return this.callDevice(v.shellyID, 'Camera.StopRecording', p);
    }

    @Component.Expose('AddZone', {params: CameraAddZoneSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async addZone(v: CameraAddZoneSchemaDto) {
        const payload: Record<string, unknown> = {
            id: v.id,
            enable: v.enable,
            type: v.type,
            coordinates: v.coordinates
        };
        if (v.color !== undefined) payload.color = v.color;
        if (v.name !== undefined) payload.name = v.name;
        return this.callDevice(v.shellyID, 'Camera.AddZone', payload);
    }

    @Component.Expose('DeleteZone', {params: CameraDeleteZoneSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async deleteZone(v: CameraDeleteZoneSchemaDto) {
        return this.callDevice(v.shellyID, 'Camera.DeleteZone', {
            id: v.id,
            zone_id: v.zone_id
        });
    }

    @Component.Expose('Zone.SetConfig', {params: CameraZoneSetConfigSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async zoneSetConfig(v: CameraZoneSetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'CameraZone.SetConfig', {
            id: v.id,
            config: v.config
        });
    }

    @Component.Expose('Storage.List', {params: CameraStorageListSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async storageList(v: CameraStorageListSchemaDto) {
        const p: Record<string, unknown> = {id: v.id ?? 0};
        if (v.offset !== undefined) p.offset = v.offset;
        return this.callDevice(v.shellyID, 'Storage.List', p);
    }

    @Component.Expose('Storage.Delete', {params: CameraStorageDeleteSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async storageDelete(v: CameraStorageDeleteSchemaDto) {
        return this.callDevice(v.shellyID, 'Storage.Delete', {
            id: v.id ?? 0,
            media_id: v.media_id
        });
    }

    @Component.Expose('Storage.Format', {params: CameraStorageFormatSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async storageFormat(v: CameraStorageFormatSchemaDto) {
        return this.callDevice(v.shellyID, 'Storage.Format', {id: v.id ?? 0});
    }

    @Component.Expose('Storage.Eject', {params: CameraStorageEjectSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async storageEject(v: CameraStorageEjectSchemaDto) {
        return this.callDevice(v.shellyID, 'Storage.Eject', {id: v.id ?? 0});
    }

    @Component.Expose('Storage.GetConfig', {
        params: CameraStorageGetConfigSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async storageGetConfig(v: CameraStorageGetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'Storage.GetConfig', {
            id: v.id ?? 0
        });
    }

    @Component.Expose('Storage.SetConfig', {
        params: CameraStorageSetConfigSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async storageSetConfig(v: CameraStorageSetConfigSchemaDto) {
        return this.callDevice(v.shellyID, 'Storage.SetConfig', {
            id: v.id ?? 0,
            config: v.config
        });
    }

    @Component.Expose('Streamer.Offer')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async streamerOffer(params: unknown) {
        const v = validateOrThrow<CameraStreamerOfferParams>(
            params,
            CAMERA_STREAMER_OFFER_PARAMS_SCHEMA
        );
        return this.callDevice(v.shellyID, 'Streamer.Offer', {
            ice_servers: v.ice_servers,
            stream_id: v.stream_id
        });
    }

    @Component.Expose('Streamer.Answer')
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async streamerAnswer(params: unknown) {
        const v = validateOrThrow<CameraStreamerAnswerParams>(
            params,
            CAMERA_STREAMER_ANSWER_PARAMS_SCHEMA
        );
        return this.callDevice(v.shellyID, 'Streamer.Answer', {
            session_id: v.session_id,
            sdp: v.sdp,
            candidates: v.candidates,
            end_of_candidates: v.end_of_candidates
        });
    }

    @Component.Expose('Streamer.SetStreamSource', {
        params: CameraStreamerSetStreamSourceParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async streamerSetStreamSource(
        v: CameraStreamerSetStreamSourceParamsSchemaDto
    ) {
        return this.callDevice(v.shellyID, 'Streamer.SetStreamSource', {
            session_id: v.session_id,
            stream_id: v.stream_id
        });
    }

    @Component.Expose('Streamer.StopStream', {
        params: CameraStreamerStopParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'execute', (p) => p?.shellyID)
    async streamerStop(v: CameraStreamerStopParamsSchemaDto) {
        return this.callDevice(v.shellyID, 'Streamer.StopStream', {
            session_id: v.session_id
        });
    }
}
