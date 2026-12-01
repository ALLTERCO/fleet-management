// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsObject, IsString} from 'class-validator';

import {
    Description,
    Field,
    OpenDto,
    Optional,
    StringMinLength
} from './_dtoClass';

@OpenDto()
export class EntityGetCapabilitiesParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), Description('Entity identifier'))
    id!: string;
}

@OpenDto()
export class EntityGetActionSchemaParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) id!: string;
    @Field(IsString(), StringMinLength(1)) action!: string;
}

@OpenDto()
export class EntityGetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), Description('Entity identifier'))
    id!: string;
}

@OpenDto()
export class EntityInvokeActionParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) id!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        Description('Action verb — must appear in GetCapabilities(id).actions')
    )
    action!: string;
    @Field(
        Optional(),
        IsObject(),
        Description(
            'Action-specific parameters. Shape depends on the action and entity type.'
        )
    )
    params?: Record<string, unknown>;
}
