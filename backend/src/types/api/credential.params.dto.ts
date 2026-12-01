// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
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
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class CredentialGetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) deviceId!: string;
}

export class CredentialRevealParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) deviceId!: string;
    @Field(Optional(), IsString(), StringMaxLength(500)) justification?: string;
}

export class CredentialSetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) deviceId!: string;
    @Field(IsString(), StringMinLength(8), StringMaxLength(200))
    password!: string;
}

export class CredentialRetryParamsSchemaDto {
    @Field(IsInt(), Min(1)) pushId!: number;
}

export class CredentialConfirmOldParamsSchemaDto {
    @Field(IsInt(), Min(1)) pushId!: number;
}

export class CredentialListFailedParamsSchemaDto {
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class CredentialGetManyParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        PublishedOnly({uniqueItems: true})
    )
    deviceIds!: string[];
}

export class CredentialRotateParamsSchemaTargetDto {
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

export class CredentialRotateParamsSchemaDto {
    @Field(NestedDto(() => CredentialRotateParamsSchemaTargetDto))
    target!: CredentialRotateParamsSchemaTargetDto;
    @Field(Optional(), IsBoolean()) includeFlagged?: boolean;
}

export class CredentialClearParamsSchemaTargetDto {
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

export class CredentialClearParamsSchemaDto {
    @Field(NestedDto(() => CredentialClearParamsSchemaTargetDto))
    target!: CredentialClearParamsSchemaTargetDto;
}

export class CredentialPushStatusParamsSchemaDto {
    @Field(IsString(), Format('uuid')) jobId!: string;
}

export class CredentialListPushesParamsSchemaDto {
    @Field(Optional(), IsString(), StringMinLength(1)) deviceId?: string;
    @Field(Optional(), IsString(), Format('uuid')) jobId?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['queued', 'in_progress', 'ok', 'failed', 'unknown'])
    )
    status?: 'queued' | 'in_progress' | 'ok' | 'failed' | 'unknown';
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}
