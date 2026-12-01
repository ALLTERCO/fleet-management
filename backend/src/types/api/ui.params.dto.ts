// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsObject, IsString} from 'class-validator';

import {
    Description,
    Field,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class UiShellyOnlyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class UiScreenSetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) on!: string;
}

export class UiSwipeParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) direction!: string;
}

export class UiTapParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class UiPlugSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        IsIn(['POWERSTRIP_UI', 'PLUGS_UI', 'PLUGUK_UI', 'PLUGPM_UI'])
    )
    component!: 'POWERSTRIP_UI' | 'PLUGS_UI' | 'PLUGUK_UI' | 'PLUGPM_UI';
    @Field(
        IsObject(),
        Description(
            'Partial config patch — device is final authority on valid keys'
        )
    )
    config!: Record<string, unknown>;
}

export class UiSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsObject(),
        Description(
            'Partial config patch — device is final authority on valid keys'
        )
    )
    config!: Record<string, unknown>;
}
