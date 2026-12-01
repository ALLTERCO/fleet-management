// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsString} from 'class-validator';

import {
    Description,
    Field,
    NestedDto,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class EthGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class EthGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class EthListClientsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class EthSetConfigParamsSchemaConfigDto {
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsBoolean()) server_mode?: boolean;
    @Field(Optional(), IsString()) ipv4mode?: string;
    @Field(Optional(), IsString(), Nullable()) ip?: string | null;
    @Field(Optional(), IsString(), Nullable()) netmask?: string | null;
    @Field(Optional(), IsString(), Nullable()) gw?: string | null;
    @Field(Optional(), IsString(), Nullable()) nameserver?: string | null;
    @Field(Optional(), IsString(), Nullable()) dhcp_start_ip?: string | null;
    @Field(Optional(), IsString(), Nullable()) dhcp_end_ip?: string | null;
}

export class EthSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(NestedDto(() => EthSetConfigParamsSchemaConfigDto))
    config!: EthSetConfigParamsSchemaConfigDto;
}
