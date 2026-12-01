// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsString} from 'class-validator';

import {
    Description,
    Field,
    NestedDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class CloudGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class CloudGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class CloudSetConfigParamsSchemaConfigDto {
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsString()) server?: string;
}

export class CloudSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(NestedDto(() => CloudSetConfigParamsSchemaConfigDto))
    config!: CloudSetConfigParamsSchemaConfigDto;
}
