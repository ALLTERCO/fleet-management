// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {
    Description,
    Field,
    OpenDto,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

@OpenDto()
export class PluginUploadParamsSchemaDto {
    @Field(
        IsString(),
        StringMaxLength(67108864),
        Description('base64 zip, capped ~50 MB decoded')
    )
    data!: string;
}

@OpenDto()
export class PluginRemoveParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) name!: string;
}
