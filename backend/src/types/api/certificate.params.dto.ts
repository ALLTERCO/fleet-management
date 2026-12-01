// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsString,
    Max,
    Min
} from 'class-validator';

import {
    Field,
    Format,
    NestedDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class CertificateListParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        IsIn(['root_ca', 'client_pair', 'server_bundle', 'device', 'other'])
    )
    kind?: 'root_ca' | 'client_pair' | 'server_bundle' | 'device' | 'other';
    @Field(Optional(), IsString(), IsIn(['imported', 'fm-issued'])) source?:
        | 'imported'
        | 'fm-issued';
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'root_ca',
            'client_cert',
            'client_key',
            'server_ca',
            'server_cert',
            'server_key'
        ])
    )
    slot?:
        | 'root_ca'
        | 'client_cert'
        | 'client_key'
        | 'server_ca'
        | 'server_cert'
        | 'server_key';
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    tag?: string;
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1), Max(3650)) expiringWithinDays?: number;
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class CertificateGetIssueDefaultsParamsSchemaDto {}

export class CertificateIssueDeviceParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64))
    shellyId!: string;
    @Field(Optional(), IsInt(), Min(1), Max(3650)) validityDays?: number;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(200))
    name?: string;
}

export class CertificateSignCsrParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(65536))
    csrPem!: string;
    @Field(Optional(), IsInt(), Min(1), Max(3650)) validityDays?: number;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(200))
    name?: string;
}

export class CertificateGetParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(Optional(), IsBoolean()) includePem?: boolean;
}

export class CertificateImportParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(200)) name!: string;
    @Field(
        IsString(),
        IsIn(['root_ca', 'client_pair', 'server_bundle', 'device', 'other'])
    )
    kind!: 'root_ca' | 'client_pair' | 'server_bundle' | 'device' | 'other';
    @Field(IsString(), StringMinLength(1), StringMaxLength(524288))
    pem!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(65536))
    privateKeyPem?: string;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(32),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(64, {each: true})
    )
    tags?: string[];
}

export class CertificateUpdateParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(200))
    name?: string;
}

export class CertificateDeleteParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class CertificateSetTagsParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(
        IsArray(),
        ArrayMaxSize(32),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(64, {each: true})
    )
    tags!: string[];
}

export class CertificateSetGroupsParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(
        IsArray(),
        ArrayMaxSize(256),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    groupIds!: number[];
}

export class CertificateExportParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(Optional(), IsBoolean()) includePrivateKey?: boolean;
}

export class CertificatePreflightPushParamsSchemaTargetDto {
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    deviceIds?: string[];
    @Field(Optional(), IsArray(), IsInt({each: true}), Min(1, {each: true}))
    groupIds?: number[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    tagKeys?: string[];
}

export class CertificatePreflightPushParamsSchemaDto {
    @Field(IsString(), Format('uuid')) certificateId!: string;
    @Field(
        IsString(),
        IsIn([
            'root_ca',
            'client_cert',
            'client_key',
            'server_ca',
            'server_cert',
            'server_key'
        ])
    )
    slot!:
        | 'root_ca'
        | 'client_cert'
        | 'client_key'
        | 'server_ca'
        | 'server_cert'
        | 'server_key';
    @Field(NestedDto(() => CertificatePreflightPushParamsSchemaTargetDto))
    target!: CertificatePreflightPushParamsSchemaTargetDto;
}

export class CertificatePushToDevicesParamsSchemaTargetDto {
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    deviceIds?: string[];
    @Field(Optional(), IsArray(), IsInt({each: true}), Min(1, {each: true}))
    groupIds?: number[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    tagKeys?: string[];
}

export class CertificatePushToDevicesParamsSchemaDto {
    @Field(IsString(), Format('uuid')) certificateId!: string;
    @Field(
        IsString(),
        IsIn([
            'root_ca',
            'client_cert',
            'client_key',
            'server_ca',
            'server_cert',
            'server_key'
        ])
    )
    slot!:
        | 'root_ca'
        | 'client_cert'
        | 'client_key'
        | 'server_ca'
        | 'server_cert'
        | 'server_key';
    @Field(NestedDto(() => CertificatePushToDevicesParamsSchemaTargetDto))
    target!: CertificatePushToDevicesParamsSchemaTargetDto;
}

export class CertificatePushStatusParamsSchemaDto {
    @Field(IsString(), Format('uuid')) jobId!: string;
}

export class CertificateListPushesParamsSchemaDto {
    @Field(Optional(), IsString(), Format('uuid')) certificateId?: string;
    @Field(Optional(), IsString(), StringMinLength(1)) deviceId?: string;
    @Field(Optional(), IsString(), Format('uuid')) jobId?: string;
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}
