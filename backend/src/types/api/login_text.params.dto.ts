// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsObject, IsString, Matches} from 'class-validator';

import {
    Field,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class LoginTextScopeSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), Matches(/^[a-zA-Z-]{2,10}$/))
    language!: string;
}

export class LoginTextGetDefaultSchemaDto {
    @Field(IsString(), Matches(/^[a-zA-Z-]{2,10}$/))
    language!: string;
}

export class LoginTextSetSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), Matches(/^[a-zA-Z-]{2,10}$/))
    language!: string;
    @Field(IsObject(), PublishedOnly({additionalProperties: true}))
    text!: Record<string, unknown>;
}
