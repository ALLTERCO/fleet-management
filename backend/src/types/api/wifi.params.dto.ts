// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsInt, IsString, Min} from 'class-validator';

import {
    Description,
    Field,
    NestedDto,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class WifiGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WifiGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WifiScanParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WifiListApClientsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WifiSavedNetworksListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WifiSavedNetworksDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class WifiSpeedTestParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WifiSetConfigParamsSchemaConfigStaDto {
    @Field(Optional(), IsString(), Nullable()) ssid?: string | null;
    @Field(Optional(), IsString(), Nullable()) pass?: string | null;
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsBoolean()) is_open?: boolean;
    @Field(Optional(), IsString()) ipv4mode?: string;
    @Field(Optional(), IsString(), Nullable()) ip?: string | null;
    @Field(Optional(), IsString(), Nullable()) netmask?: string | null;
    @Field(Optional(), IsString(), Nullable()) gw?: string | null;
    @Field(Optional(), IsString(), Nullable()) nameserver?: string | null;
}

export class WifiSetConfigParamsSchemaConfigSta1Dto {
    @Field(Optional(), IsString(), Nullable()) ssid?: string | null;
    @Field(Optional(), IsString(), Nullable()) pass?: string | null;
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsBoolean()) is_open?: boolean;
    @Field(Optional(), IsString()) ipv4mode?: string;
    @Field(Optional(), IsString(), Nullable()) ip?: string | null;
    @Field(Optional(), IsString(), Nullable()) netmask?: string | null;
    @Field(Optional(), IsString(), Nullable()) gw?: string | null;
    @Field(Optional(), IsString(), Nullable()) nameserver?: string | null;
}

export class WifiSetConfigParamsSchemaConfigApRangeExtenderDto {
    @Field(IsBoolean()) enable!: boolean;
}

export class WifiSetConfigParamsSchemaConfigApDto {
    @Field(Optional(), IsString()) ssid?: string;
    @Field(Optional(), IsString(), Nullable()) pass?: string | null;
    @Field(Optional(), IsBoolean()) is_open?: boolean;
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(
        Optional(),
        NestedDto(() => WifiSetConfigParamsSchemaConfigApRangeExtenderDto)
    )
    range_extender?: WifiSetConfigParamsSchemaConfigApRangeExtenderDto;
}

export class WifiSetConfigParamsSchemaConfigRoamDto {
    @Field(Optional(), IsInt()) rssi_thr?: number;
    @Field(Optional(), IsInt()) interval?: number;
}

export class WifiSetConfigParamsSchemaConfigDto {
    @Field(
        Optional(),
        NestedDto(() => WifiSetConfigParamsSchemaConfigStaDto)
    )
    sta?: WifiSetConfigParamsSchemaConfigStaDto;
    @Field(
        Optional(),
        NestedDto(() => WifiSetConfigParamsSchemaConfigSta1Dto)
    )
    sta1?: WifiSetConfigParamsSchemaConfigSta1Dto;
    @Field(
        Optional(),
        NestedDto(() => WifiSetConfigParamsSchemaConfigApDto)
    )
    ap?: WifiSetConfigParamsSchemaConfigApDto;
    @Field(
        Optional(),
        NestedDto(() => WifiSetConfigParamsSchemaConfigRoamDto)
    )
    roam?: WifiSetConfigParamsSchemaConfigRoamDto;
}

export class WifiSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(NestedDto(() => WifiSetConfigParamsSchemaConfigDto))
    config!: WifiSetConfigParamsSchemaConfigDto;
}
