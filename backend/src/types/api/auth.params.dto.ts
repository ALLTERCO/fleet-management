// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsString, Max, Min} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class AuthMintScopedTokenParamsSchemaDto {
    @Field(IsString(), IsIn(['devices.create'])) purpose!: 'devices.create';
    @Field(Optional(), IsInt(), Min(1), Max(1800)) ttlSec?: number;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    organizationId?: string;
}
