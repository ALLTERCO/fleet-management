// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsObject, IsString} from 'class-validator';

import {Field, Optional, PublishedOnly, StringMinLength} from './_dtoClass';

export class AdminListCommandsParamsSchemaDto {}

export class AdminReconcileDevicesParamsSchemaDto {}

export class AdminPostgresCallParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) name!: string;
    @Field(Optional(), IsObject(), PublishedOnly({additionalProperties: true}))
    args?: Record<string, unknown>;
    @Field(Optional(), IsInt()) txId?: number;
}
