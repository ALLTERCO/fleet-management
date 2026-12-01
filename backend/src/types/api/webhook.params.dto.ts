// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsArray, IsBoolean, IsInt, IsString} from 'class-validator';

import {
    Description,
    Field,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class WebhookListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WebhookListSupportedParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WebhookListAllSupportedParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsInt()) offset?: number;
}

export class WebhookDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
}

export class WebhookDeleteAllParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class WebhookCreateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) cid!: number;
    @Field(IsString()) event!: string;
    @Field(IsArray(), IsString({each: true})) urls!: string[];
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsString()) name?: string;
    @Field(Optional(), IsString(), Nullable()) ssl_ca?: string | null;
    @Field(Optional(), IsArray(), IsString({each: true}))
    active_between?: string[];
    @Field(Optional(), IsString()) condition?: string;
    @Field(Optional(), IsInt()) repeat_period?: number;
}

export class WebhookUpdateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsInt()) cid?: number;
    @Field(Optional(), IsString()) event?: string;
    @Field(Optional(), IsArray(), IsString({each: true})) urls?: string[];
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsString()) name?: string;
    @Field(Optional(), IsString(), Nullable()) ssl_ca?: string | null;
    @Field(Optional(), IsArray(), IsString({each: true}))
    active_between?: string[];
    @Field(Optional(), IsString()) condition?: string;
    @Field(Optional(), IsInt()) repeat_period?: number;
}
