// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsObject, IsString, Max, Min} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class VirtualDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), StringMinLength(1)) key!: string;
}

export class VirtualAddParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        IsIn(['boolean', 'text', 'number', 'enum', 'group', 'button'])
    )
    type!: 'boolean' | 'text' | 'number' | 'enum' | 'group' | 'button';
    @Field(Optional(), IsObject()) config?: Record<string, unknown>;
    @Field(
        Optional(),
        IsInt(),
        Min(200),
        Max(299),
        Description(
            'Desired component id (firmware 1.4+). First free id when omitted.'
        )
    )
    id?: number;
}
