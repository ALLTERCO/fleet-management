// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsObject, IsString} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class IrcodeGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsObject(),
        Description(
            'Device-defined params (preview firmware; not yet documented). Passed through unchanged.'
        )
    )
    params?: Record<string, unknown>;
}

export class IrcodeGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsObject(),
        Description(
            'Device-defined params (preview firmware; not yet documented). Passed through unchanged.'
        )
    )
    params?: Record<string, unknown>;
}

export class IrcodeSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsObject(),
        Description(
            'Device-defined params (preview firmware; not yet documented). Passed through unchanged.'
        )
    )
    params?: Record<string, unknown>;
}

export class IrcodeEmitParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsObject(),
        Description(
            'Device-defined params (preview firmware; not yet documented). Passed through unchanged.'
        )
    )
    params?: Record<string, unknown>;
}
