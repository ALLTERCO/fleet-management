// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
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

export class TrvGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
}

export class TrvGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
}

export class TrvGetRemoteDeviceInfoParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
}

export class TrvUpdateFirmwareParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsBoolean()) bootloader?: boolean;
    @Field(Optional(), IsString(), StringMinLength(1)) url?: string;
}

export class TrvShellyIdWithThermostatSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
}

export class TrvSetTargetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(IsNumber()) target_C!: number;
}

export class TrvSetBoostParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(Optional(), IsInt(), Min(1)) duration?: number;
}

export class TrvSetOverrideParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(IsNumber()) target_C!: number;
    @Field(IsInt(), Min(1)) duration!: number;
}

export class TrvSetExternalTemperatureParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(Optional(), IsNumber()) t_C?: number;
}

export class TrvSetPositionParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(IsNumber(), Min(0), Max(100)) pos!: number;
}

export class TrvFlagParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(
        IsString(),
        IsIn([
            'floor_heating',
            'accel',
            'auto_calibrate',
            'anticlog',
            'power_save',
            'silent_mode'
        ])
    )
    flag!:
        | 'floor_heating'
        | 'accel'
        | 'auto_calibrate'
        | 'anticlog'
        | 'power_save'
        | 'silent_mode';
}

export class TrvShowMessageParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(IsString(), StringMinLength(1), StringMaxLength(10))
    message!: string;
}

export class TrvPairingCompleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt(), Min(0)) thermostatId?: number;
    @Field(IsBoolean()) success!: boolean;
}

export class TrvScheduleListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt()) thermostatId?: number;
}

export class TrvScheduleRemoveParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt()) thermostatId?: number;
    @Field(IsInt()) ruleId!: number;
}

export class TrvSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(
        IsObject(),
        Description(
            'Partial config patch — device is final authority on valid keys'
        )
    )
    config!: Record<string, unknown>;
}

export class TrvCallParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(IsString(), StringMinLength(1)) method!: string;
    @Field(Optional(), IsObject()) params?: Record<string, unknown>;
}

export class TrvScheduleAddParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('BluTrv component index on the gateway')
    )
    id!: number;
    @Field(Optional(), IsInt()) thermostatId?: number;
    @Field(IsInt(), Min(0), Max(23)) hour!: number;
    @Field(IsInt(), Min(0), Max(59)) minute!: number;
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
    @Field(IsNumber()) target_C!: number;
    @Field(Optional(), IsBoolean()) enable?: boolean;
}
