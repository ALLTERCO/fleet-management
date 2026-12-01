// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsInt,
    IsObject,
    IsString,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    NestedDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class ScheduleListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class ScheduleDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class ScheduleDeleteAllParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class ScheduleCreateParamsSchemaCallsDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    method!: string;
    @Field(Optional(), IsObject()) params?: Record<string, unknown>;
}

export class ScheduleCreateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    timespec!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(20),
        NestedDto(() => ScheduleCreateParamsSchemaCallsDto, {each: true})
    )
    calls!: ScheduleCreateParamsSchemaCallsDto[];
}

export class ScheduleUpdateParamsSchemaCallsDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    method!: string;
    @Field(Optional(), IsObject()) params?: Record<string, unknown>;
}

export class ScheduleUpdateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    timespec?: string;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(20),
        NestedDto(() => ScheduleUpdateParamsSchemaCallsDto, {each: true})
    )
    calls?: ScheduleUpdateParamsSchemaCallsDto[];
}
