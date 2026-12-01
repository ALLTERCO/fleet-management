// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsInt, IsObject, IsString, Max, Min} from 'class-validator';

import {
    Description,
    Field,
    MaxBytes,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class DeviceShellyOnlyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class DeviceNoParamsSchemaDto {}

export class DeviceCheckReplacementParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    oldShellyID!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    newShellyID!: string;
}

export class DeviceSetEmLiveDebugParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsBoolean(),
        Description(
            'true starts (or extends) the capture; false stops it and deletes what it captured.'
        )
    )
    enabled!: boolean;
}

export class DeviceGetStatusTimelineParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        Description('Status field path (e.g. "switch:0.output")')
    )
    field!: string;
    @Field(IsString(), Description('ISO 8601 start timestamp')) from!: string;
    @Field(IsString(), Description('ISO 8601 end timestamp')) to!: string;
}

export class DeviceGetStatusHistoryParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        Description('Status field path (e.g. "switch:0.apower")')
    )
    field!: string;
    @Field(IsString(), Description('ISO 8601 start timestamp')) from!: string;
    @Field(IsString(), Description('ISO 8601 end timestamp')) to!: string;
}

export class DeviceValidateConfigurationParamsSchemaDto {
    @Field(
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxBytes(65536)
    )
    config!: Record<string, unknown>;
}

export class DeviceCallParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(160),
        Description(
            'Shelly device RPC method, for example Shelly.GetDeviceInfo'
        )
    )
    method!: string;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxBytes(65536),
        Description(
            'Shelly device RPC params object, limited to 64 KiB serialized'
        )
    )
    params?: Record<string, unknown>;
    @Field(
        Optional(),
        IsString(),
        StringMaxLength(32),
        Description(
            'Saved action this call belongs to. Written to the audit row only; never used for permissions.'
        )
    )
    actionId?: string;
}

export class DeviceReplaceHardwareParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    oldShellyID!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    newShellyID!: string;
    @Field(Optional(), IsObject(), PublishedOnly({additionalProperties: true}))
    confirmedMapping?: Record<string, unknown>;
}

export class DeviceSetJournalDebugParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Max(240),
        Description(
            'How long every frame of the device is journaled. 0 turns it off.'
        )
    )
    minutes!: number;
}

export class DeviceGetEmLiveDebugParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsInt(),
        Min(0),
        Description(
            'Return frames after this id (the last id of the previous page).'
        )
    )
    after?: number;
    @Field(
        Optional(),
        IsInt(),
        Min(1),
        Max(5000),
        Description('Frames per page. Default 1000.')
    )
    limit?: number;
}
