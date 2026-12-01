// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsInt, IsObject, IsString} from 'class-validator';

import {
    Description,
    Field,
    NestedDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class KnxGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class KnxGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class KnxComponentKeyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) key!: string;
}

export class KnxListComponentsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsInt()) offset?: number;
}

export class KnxSetConfigParamsSchemaConfigRoutingDto {
    @Field(Optional(), IsString()) addr?: string;
}

export class KnxSetConfigParamsSchemaConfigDto {
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsString()) ia?: string;
    @Field(
        Optional(),
        NestedDto(() => KnxSetConfigParamsSchemaConfigRoutingDto)
    )
    routing?: KnxSetConfigParamsSchemaConfigRoutingDto;
}

export class KnxSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(NestedDto(() => KnxSetConfigParamsSchemaConfigDto))
    config!: KnxSetConfigParamsSchemaConfigDto;
}

export class KnxSetComponentConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) key!: string;
    @Field(IsObject()) config!: Record<string, unknown>;
}
