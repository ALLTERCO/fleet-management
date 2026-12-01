// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsObject,
    IsString,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class CuryGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CuryGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class CurySetAwayModeParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsBoolean()) on!: boolean;
}

export class CurySetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsString(), IsIn(['left', 'right'])) slot!: 'left' | 'right';
    @Field(Optional(), IsBoolean()) on?: boolean;
    @Field(Optional(), IsNumber(), Min(0), Max(100)) intensity?: number;
}

export class CuryBoostParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsString(), IsIn(['left', 'right'])) slot!: 'left' | 'right';
}

export class CuryStopBoostParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsString(), IsIn(['left', 'right'])) slot!: 'left' | 'right';
}

export class CuryGetVialInfoParamsSchemaDto {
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
        IsString(),
        IsIn(['left', 'right']),
        Description('Optional slot — defaults to both')
    )
    slot?: 'left' | 'right';
}

export class CurySetConfigParamsSchemaDto {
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
