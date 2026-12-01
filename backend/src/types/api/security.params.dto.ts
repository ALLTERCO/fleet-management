// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsString} from 'class-validator';

import {
    Description,
    Field,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class SecurityPutUserCaParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsString(),
        Description('PEM contents, or null to delete'),
        Nullable()
    )
    data?: string | null;
    @Field(IsBoolean()) append!: boolean;
}

export class SecurityPutTlsClientCertParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsString(),
        Description('PEM contents, or null to delete'),
        Nullable()
    )
    data?: string | null;
    @Field(IsBoolean()) append!: boolean;
}

export class SecurityPutTlsClientKeyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsString(),
        Description('PEM contents, or null to delete'),
        Nullable()
    )
    data?: string | null;
    @Field(IsBoolean()) append!: boolean;
}

export class SecurityPutHttpServerCertParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsString(),
        Description('PEM contents, or null to delete'),
        Nullable()
    )
    data?: string | null;
    @Field(IsBoolean()) append!: boolean;
}

export class SecurityPutHttpServerKeyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsString(),
        Description('PEM contents, or null to delete'),
        Nullable()
    )
    data?: string | null;
    @Field(IsBoolean()) append!: boolean;
}

export class SecurityPutHttpServerCaBundleParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsString(),
        Description('PEM contents, or null to delete'),
        Nullable()
    )
    data?: string | null;
    @Field(IsBoolean()) append!: boolean;
}
