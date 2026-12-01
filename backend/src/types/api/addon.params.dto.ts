// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsObject, IsString, Min} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class AddonShellyOnlyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class AddonSensorRemovePeripheralParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), StringMinLength(1)) component!: string;
}

export class AddonProOutputAddPeripheralParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), StringMinLength(1)) type!: string;
}

export class AddonProOutputRemovePeripheralParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), StringMinLength(1)) component!: string;
}

export class AddonPeripheralGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        IsIn([
            'Temperature',
            'Humidity',
            'Illuminance',
            'Input',
            'Voltmeter',
            'Switch',
            'DevicePower'
        ])
    )
    component!:
        | 'Temperature'
        | 'Humidity'
        | 'Illuminance'
        | 'Input'
        | 'Voltmeter'
        | 'Switch'
        | 'DevicePower';
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class AddonSensorAddPeripheralParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), StringMinLength(1)) type!: string;
    @Field(Optional(), IsObject()) attrs?: Record<string, unknown>;
}

export class AddonPeripheralSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        IsIn([
            'Temperature',
            'Humidity',
            'Illuminance',
            'Input',
            'Voltmeter',
            'Switch',
            'DevicePower'
        ])
    )
    component!:
        | 'Temperature'
        | 'Humidity'
        | 'Illuminance'
        | 'Input'
        | 'Voltmeter'
        | 'Switch'
        | 'DevicePower';
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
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
