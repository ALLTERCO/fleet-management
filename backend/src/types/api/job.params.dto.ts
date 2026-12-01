// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsString} from 'class-validator';

import {Field, Optional, StringMinLength} from './_dtoClass';

export class JobGetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) jobId!: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['certificate', 'credential', 'backup', 'firmware'])
    )
    kind?: 'certificate' | 'credential' | 'backup' | 'firmware';
}

export class JobControlParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) jobId!: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['certificate', 'credential', 'backup', 'firmware'])
    )
    kind?: 'certificate' | 'credential' | 'backup' | 'firmware';
}
