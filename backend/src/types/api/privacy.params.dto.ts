// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {Field, StringMaxLength, StringMinLength} from './_dtoClass';

export class PrivacyScopeParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
}
