// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {Field, Format} from './_dtoClass';

export class MobileSyncDeltaParamsSchemaDto {
    @Field(IsString(), Format('date-time')) since!: string;
}
