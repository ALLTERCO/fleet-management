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

export class ScriptListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class ScriptCreateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsString()) name?: string;
}

export class ScriptIdParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
}

export class ScriptGetCodeParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsInt()) offset?: number;
    @Field(Optional(), IsInt()) len?: number;
}

export class ScriptPutCodeParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
    @Field(IsString()) code!: string;
    @Field(Optional(), IsInt()) offset?: number;
    @Field(Optional(), IsBoolean()) append?: boolean;
}

export class ScriptEvalParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
    @Field(IsString()) code!: string;
}

export class ScriptSetConfigParamsSchemaConfigDto {
    @Field(Optional(), IsString()) name?: string;
    @Field(Optional(), IsBoolean()) enable?: boolean;
}

export class ScriptSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
    @Field(NestedDto(() => ScriptSetConfigParamsSchemaConfigDto))
    config!: ScriptSetConfigParamsSchemaConfigDto;
}
