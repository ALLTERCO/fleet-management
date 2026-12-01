// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsInt, IsString} from 'class-validator';

import {
    Description,
    Field,
    NestedDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class BleGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BleGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BleStartPairingParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsInt()) timeout?: number;
}

export class BleStopPairingParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BleListPairedDevicesParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BleDeletePairedDeviceParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) addr!: string;
}

export class BleCloudrelayListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BleCloudrelayListInfosParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BleSetConfigParamsSchemaConfigRpcDto {
    @Field(Optional(), IsBoolean()) enable?: boolean;
}

export class BleSetConfigParamsSchemaConfigObserverDto {
    @Field(Optional(), IsBoolean()) enable?: boolean;
}

export class BleSetConfigParamsSchemaConfigDto {
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(
        Optional(),
        NestedDto(() => BleSetConfigParamsSchemaConfigRpcDto)
    )
    rpc?: BleSetConfigParamsSchemaConfigRpcDto;
    @Field(
        Optional(),
        NestedDto(() => BleSetConfigParamsSchemaConfigObserverDto)
    )
    observer?: BleSetConfigParamsSchemaConfigObserverDto;
}

export class BleSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(NestedDto(() => BleSetConfigParamsSchemaConfigDto))
    config!: BleSetConfigParamsSchemaConfigDto;
}
