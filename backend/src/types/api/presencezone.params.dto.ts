// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsObject, IsString, Min} from 'class-validator';

import {
    Description,
    Field,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class PresenceZoneGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class PresenceZoneGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class PresenceZoneSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}
