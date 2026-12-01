// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsArray, IsInt, IsObject, IsString, Min} from 'class-validator';

import {
    Description,
    Field,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

@OpenDto({explicit: true})
export class CoverOpenCloseParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(
        Optional(),
        IsInt(),
        Description('Seconds to run (device-validated).')
    )
    duration?: number;
}

export class CoverIdParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

@OpenDto({explicit: true})
export class CoverGoToPositionParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(
        Optional(),
        IsInt(),
        Description('Target position 0..100 (device-validated).')
    )
    pos?: number;
    @Field(
        Optional(),
        IsInt(),
        Description('Target slat 0..100 (device-validated).')
    )
    slat_pos?: number;
}

export class CoverGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CoverGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CoverSetConfigParamsSchemaDto {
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

export class CoverResetCountersParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(Optional(), IsArray(), IsString({each: true})) types?: string[];
}
