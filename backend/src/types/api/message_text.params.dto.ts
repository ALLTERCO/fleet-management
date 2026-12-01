// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsString, Matches} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class MessageTextScopeSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(
        IsString(),
        IsIn([
            'init',
            'password_reset',
            'verify_email',
            'verify_phone',
            'verify_sms_otp',
            'verify_email_otp',
            'domain_claimed',
            'passwordless_registration',
            'password_change',
            'invite_user'
        ])
    )
    type!:
        | 'init'
        | 'password_reset'
        | 'verify_email'
        | 'verify_phone'
        | 'verify_sms_otp'
        | 'verify_email_otp'
        | 'domain_claimed'
        | 'passwordless_registration'
        | 'password_change'
        | 'invite_user';
    @Field(IsString(), Matches(/^[a-zA-Z-]{2,10}$/))
    language!: string;
}

export class MessageTextGetDefaultSchemaDto {
    @Field(
        IsString(),
        IsIn([
            'init',
            'password_reset',
            'verify_email',
            'verify_phone',
            'verify_sms_otp',
            'verify_email_otp',
            'domain_claimed',
            'passwordless_registration',
            'password_change',
            'invite_user'
        ])
    )
    type!:
        | 'init'
        | 'password_reset'
        | 'verify_email'
        | 'verify_phone'
        | 'verify_sms_otp'
        | 'verify_email_otp'
        | 'domain_claimed'
        | 'passwordless_registration'
        | 'password_change'
        | 'invite_user';
    @Field(IsString(), Matches(/^[a-zA-Z-]{2,10}$/))
    language!: string;
}

export class MessageTextSetSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(
        IsString(),
        IsIn([
            'init',
            'password_reset',
            'verify_email',
            'verify_phone',
            'verify_sms_otp',
            'verify_email_otp',
            'domain_claimed',
            'passwordless_registration',
            'password_change',
            'invite_user'
        ])
    )
    type!:
        | 'init'
        | 'password_reset'
        | 'verify_email'
        | 'verify_phone'
        | 'verify_sms_otp'
        | 'verify_email_otp'
        | 'domain_claimed'
        | 'passwordless_registration'
        | 'password_change'
        | 'invite_user';
    @Field(IsString(), Matches(/^[a-zA-Z-]{2,10}$/))
    language!: string;
    @Field(Optional(), IsString(), StringMaxLength(200)) title?: string;
    @Field(Optional(), IsString(), StringMaxLength(200)) preHeader?: string;
    @Field(Optional(), IsString(), StringMaxLength(200)) subject?: string;
    @Field(Optional(), IsString(), StringMaxLength(200)) greeting?: string;
    @Field(Optional(), IsString(), StringMaxLength(4000)) text?: string;
    @Field(Optional(), IsString(), StringMaxLength(100)) buttonText?: string;
    @Field(Optional(), IsString(), StringMaxLength(500)) footerText?: string;
}
