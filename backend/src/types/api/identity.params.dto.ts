// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsIn, IsString, Matches} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class IdentityRotateSchemaDto {}

export class IdentityListIdpsSchemaDto {}

export class IdentityDeleteIdpSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) id!: string;
}

export class IdentityGetScimSchemaDto {}

export class IdentitySetScimSchemaDto {
    @Field(IsBoolean()) enabled!: boolean;
}

export class IdentityGetJwtIntentSchemaDto {}

export class IdentityGetSmtpSettingsSchemaDto {}

export class IdentitySetSmtpSettingsSchemaDto {
    @Field(IsBoolean()) enabled!: boolean;
    @Field(IsString(), IsIn(['none', 'plain'])) authMode!: 'none' | 'plain';
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(512))
    host?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(3),
        StringMaxLength(320),
        Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
    )
    senderAddress?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(256))
    senderName?: string;
    @Field(Optional(), IsBoolean()) tls?: boolean;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(512))
    user?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(2048))
    password?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(3),
        StringMaxLength(320),
        Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
    )
    replyToAddress?: string;
    @Field(Optional(), IsString(), StringMaxLength(512)) description?: string;
}

export class IdentityTestSmtpSettingsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(320),
        Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
    )
    receiverAddress!: string;
    @Field(IsString(), IsIn(['none', 'plain'])) authMode!: 'none' | 'plain';
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    id?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(512))
    host?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(3),
        StringMaxLength(320),
        Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
    )
    senderAddress?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(256))
    senderName?: string;
    @Field(Optional(), IsBoolean()) tls?: boolean;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(512))
    user?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(2048))
    password?: string;
}
