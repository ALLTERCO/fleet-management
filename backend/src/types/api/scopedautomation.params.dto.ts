// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsString, Min} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class ScopedAutomationIdParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) id!: string;
}

export class ScopedAutomationDeleteParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) id!: string;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
}

export class ScopedAutomationRunParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) id!: string;
    @Field(IsString(), StringMinLength(32), StringMaxLength(256))
    executionToken!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    invocationId?: string;
}
