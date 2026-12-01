// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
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

export class ThermostatShellyIdParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
}

export class ThermostatStepTargetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(Optional(), IsNumber(), Min(0)) delta?: number;
}

export class ThermostatScheduleSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsBoolean()) enable!: boolean;
}

export class ThermostatScheduleCreateProfileParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsString(), StringMinLength(1)) name!: string;
}

export class ThermostatScheduleListRulesParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsInt(), Min(0)) profile_id!: number;
}

export class ThermostatScheduleDeleteRuleParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsInt(), Min(0)) ruleId!: number;
}

export class ThermostatScheduleRenameProfileParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsInt(), Min(0)) profile_id!: number;
    @Field(IsString(), StringMinLength(1)) name!: string;
}

export class ThermostatScheduleProfileIdParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsInt(), Min(0)) profile_id!: number;
}

export class ThermostatDebugSetSensorTemperatureParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsNumber()) t_C!: number;
}

export class ThermostatCreateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsObject()) config?: Record<string, unknown>;
}

export class ThermostatSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class ThermostatScheduleCreateRuleParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Description('Thermostat component index'))
    id!: number;
    @Field(IsInt(), Min(0)) profile_id!: number;
    @Field(IsInt(), Min(0), Max(23)) hour!: number;
    @Field(IsInt(), Min(0), Max(59)) minute!: number;
    @Field(IsNumber()) target_C!: number;
    @Field(Optional(), IsBoolean()) enable?: boolean;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(7),
        IsInt({each: true}),
        Min(0, {each: true}),
        Max(6, {each: true})
    )
    days?: number[];
}
