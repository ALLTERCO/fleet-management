// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsIn, IsString, Matches} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class BrandingGetPolicyParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
}

export class BrandingGetDefaultParamsSchemaDto {}

export class BrandingSetPolicyParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    primaryColor?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    warnColor?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    backgroundColor?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    fontColor?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    primaryColorDark?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    warnColorDark?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    backgroundColorDark?: string;
    @Field(Optional(), IsString(), Matches(/^#[0-9a-fA-F]{6}$/))
    fontColorDark?: string;
    @Field(Optional(), IsBoolean()) hideLoginNameSuffix?: boolean;
    @Field(Optional(), IsBoolean()) disableWatermark?: boolean;
    @Field(
        Optional(),
        IsString(),
        IsIn(['THEME_MODE_AUTO', 'THEME_MODE_LIGHT', 'THEME_MODE_DARK'])
    )
    themeMode?: 'THEME_MODE_AUTO' | 'THEME_MODE_LIGHT' | 'THEME_MODE_DARK';
}

export class BrandingSetLogoParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(1500000))
    fileBase64!: string;
    @Field(
        IsString(),
        IsIn(['image/png', 'image/svg+xml', 'image/jpeg', 'image/webp'])
    )
    contentType!: 'image/png' | 'image/svg+xml' | 'image/jpeg' | 'image/webp';
    @Field(IsString(), IsIn(['light', 'dark'])) theme!: 'light' | 'dark';
}

export class BrandingDeleteLogoParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), IsIn(['light', 'dark'])) theme!: 'light' | 'dark';
}

export class BrandingSetIconParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(1500000))
    fileBase64!: string;
    @Field(
        IsString(),
        IsIn(['image/png', 'image/svg+xml', 'image/x-icon', 'image/webp'])
    )
    contentType!: 'image/png' | 'image/svg+xml' | 'image/x-icon' | 'image/webp';
    @Field(IsString(), IsIn(['light', 'dark'])) theme!: 'light' | 'dark';
}

export class BrandingSetFontParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(5000000))
    fileBase64!: string;
    @Field(
        IsString(),
        IsIn(['font/ttf', 'application/font-ttf', 'application/x-font-ttf'])
    )
    contentType!:
        | 'font/ttf'
        | 'application/font-ttf'
        | 'application/x-font-ttf';
}

export class BrandingSetMailTemplateParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(1000000))
    html!: string;
}
