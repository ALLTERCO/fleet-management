// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {
    Description,
    Field,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class XmodApplyProductJwsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) jws!: string;
}

export class XmodGetProductJwsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class XmodGetInfoParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}
