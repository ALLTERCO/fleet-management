// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, Min} from 'class-validator';

import {Field} from './_dtoClass';

export class LocationUploadTicketParamsSchemaDto {
    @Field(IsInt(), Min(1)) locationId!: number;
}
