// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsNumber, IsObject, IsString} from 'class-validator';

import {
    Description,
    Field,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class HttpGetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) url!: string;
    @Field(Optional(), IsNumber()) timeout?: number;
    @Field(Optional(), IsString(), Nullable()) ssl_ca?: string | null;
}

export class HttpPostParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) url!: string;
    @Field(Optional(), IsString()) body?: string;
    @Field(Optional(), IsString()) body_b64?: string;
    @Field(Optional(), IsString()) content_type?: string;
    @Field(Optional(), IsNumber()) timeout?: number;
    @Field(Optional(), IsString(), Nullable()) ssl_ca?: string | null;
}

export class HttpRequestParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) method!: string;
    @Field(IsString()) url!: string;
    @Field(Optional(), IsString()) body?: string;
    @Field(Optional(), IsString()) body_b64?: string;
    @Field(Optional(), IsObject()) headers?: Record<string, unknown>;
    @Field(Optional(), IsNumber()) timeout?: number;
    @Field(Optional(), IsString(), Nullable()) ssl_ca?: string | null;
}
