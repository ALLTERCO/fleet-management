// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsObject,
    IsString,
    Max,
    Min
} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class CameraGetConfigParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CameraGetStatusParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CameraZoneGetConfigParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CameraZoneGetStatusParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CameraStorageGetStatusParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
}

export class CameraGetCapabilitiesSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CameraCaptureImageSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(Optional(), IsInt(), Min(0)) stream?: number;
}

export class CameraStopRecordingSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    rec_id?: string;
}

export class CameraDeleteZoneSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsInt(), Min(0)) zone_id!: number;
}

export class CameraStorageListSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class CameraStorageDeleteSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
    @Field(IsString(), StringMinLength(1), StringMaxLength(64))
    media_id!: string;
}

export class CameraStorageFormatSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
}

export class CameraStorageEjectSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
}

export class CameraStorageGetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
}

export class CameraStreamerSetStreamSourceParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsString()) session_id!: string;
    @Field(IsInt()) stream_id!: number;
}

export class CameraStreamerStopParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsString()) session_id!: string;
}

export class CameraSetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class CameraStreamerGetAnswerParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsString(), StringMinLength(1)) sdp!: string;
    @Field(IsArray(), IsString({each: true}), StringMinLength(1, {each: true}))
    ice_servers!: string[];
    @Field(Optional(), IsInt(), Min(0)) stream_id?: number;
    @Field(Optional(), IsString(), StringMinLength(1)) session_id?: string;
}

export class CameraStartRecordingSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsInt(), Min(1)) duration!: number;
    @Field(IsInt(), Min(0)) stream!: number;
}

export class CameraAddZoneSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsBoolean()) enable!: boolean;
    @Field(IsString(), IsIn(['motion', 'privacy'])) type!: 'motion' | 'privacy';
    @Field(IsArray(), ArrayMinSize(4), IsNumber({}, {each: true}))
    coordinates!: number[];
    @Field(
        Optional(),
        IsArray(),
        IsInt({each: true}),
        Min(0, {each: true}),
        Max(255, {each: true})
    )
    color?: number[];
    @Field(Optional(), IsString(), StringMaxLength(64)) name?: string;
}

export class CameraZoneSetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class CameraStorageSetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(0)) id?: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}
