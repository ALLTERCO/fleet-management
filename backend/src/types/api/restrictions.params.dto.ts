// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsString,
    Matches
} from 'class-validator';

import {Field, Optional} from './_dtoClass';

export class RestrictionsGetSchemaDto {}

export class RestrictionsSetSchemaDto {
    @Field(Optional(), IsBoolean()) disallowPublicOrgRegistration?: boolean;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(50),
        IsString({each: true}),
        Matches(/^[a-zA-Z-]{2,10}$/, {each: true})
    )
    allowedLanguages?: string[];
}
