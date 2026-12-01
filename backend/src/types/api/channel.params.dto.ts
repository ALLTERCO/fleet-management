// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsString, Matches} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class ChannelListProvidersParamsSchemaDto {}

export class ChannelGetParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class ChannelDeleteParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}
