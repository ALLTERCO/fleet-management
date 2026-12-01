// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {Field, OpenDto, StringMinLength} from './_dtoClass';

@OpenDto()
export class GrafanaGetDashboardParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) slug!: string;
}
