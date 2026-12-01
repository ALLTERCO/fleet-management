// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {Field, OpenDto, Optional, StringMinLength} from './_dtoClass';

@OpenDto()
export class StorageGetItemParamsDto {
    @Field(Optional(), IsString(), StringMinLength(1)) registry?: string;
    @Field(IsString(), StringMinLength(1)) key!: string;
}
