// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsString} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class KvsGetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) key!: string;
}

export class KvsGetManyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsString()) match?: string;
    @Field(Optional(), IsInt()) offset?: number;
}

export class KvsDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) key!: string;
    @Field(Optional(), IsString()) etag?: string;
}

export class KvsListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsString()) match?: string;
    @Field(Optional(), IsInt()) offset?: number;
}
