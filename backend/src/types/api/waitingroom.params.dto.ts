// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsString,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class WaitingroomEntryParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) entryId!: string;
}

export class WaitingroomAcceptAllStartParamsSchemaDto {
    @Field(Optional(), IsInt()) groupId?: number;
}

export class WaitingroomJobRefParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) jobId!: string;
}

export class WaitingroomApproveParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) entryId!: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['bind_existing_device', 'create_new_device', 'bind_connector'])
    )
    action?: 'bind_existing_device' | 'create_new_device' | 'bind_connector';
    @Field(Optional(), IsString(), StringMinLength(1)) deviceId?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'wall-display-local-ws',
            'shelly-pro-em-wss-token',
            'shelly-pro-em-wss-certificate',
            'modbus-tcp-connector'
        ])
    )
    profileId?:
        | 'wall-display-local-ws'
        | 'shelly-pro-em-wss-token'
        | 'shelly-pro-em-wss-certificate'
        | 'modbus-tcp-connector';
    @Field(Optional(), IsInt()) groupId?: number;
}

export class WaitingroomRejectParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) entryId!: string;
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'token_expired',
            'pending_token_not_finalized',
            'certificate_expired',
            'certificate_not_yet_valid',
            'wrong_transport',
            'legacy_ws_disabled',
            'connection_cap_reached',
            'rate_limit_exceeded',
            'identity_disabled',
            'device_not_bound',
            'token_revoked',
            'certificate_revoked',
            'certificate_cross_org',
            'device_id_mismatch',
            'blocked_ip',
            'operator_quarantine',
            'credential_replay_suspected',
            'unknown_security_model',
            'malformed_handshake'
        ])
    )
    reasonCode?:
        | 'token_expired'
        | 'pending_token_not_finalized'
        | 'certificate_expired'
        | 'certificate_not_yet_valid'
        | 'wrong_transport'
        | 'legacy_ws_disabled'
        | 'connection_cap_reached'
        | 'rate_limit_exceeded'
        | 'identity_disabled'
        | 'device_not_bound'
        | 'token_revoked'
        | 'certificate_revoked'
        | 'certificate_cross_org'
        | 'device_id_mismatch'
        | 'blocked_ip'
        | 'operator_quarantine'
        | 'credential_replay_suspected'
        | 'unknown_security_model'
        | 'malformed_handshake';
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(1024),
        Description(
            'Optional free-text note saved with the rejection, next to reasonCode.'
        )
    )
    detail?: string;
}

@OpenDto()
export class WaitingroomAcceptByIdParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    ids!: number[];
    @Field(Optional(), IsInt()) groupId?: number;
}

@OpenDto()
export class WaitingroomAcceptByExternalIdParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(5000),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    externalIds!: string[];
    @Field(Optional(), IsInt()) groupId?: number;
}

@OpenDto()
export class WaitingroomAcceptBulkStartParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(5000),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    externalIds!: string[];
    @Field(Optional(), IsInt()) groupId?: number;
}

@OpenDto()
export class WaitingroomRejectPendingParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    shellyIDs!: string[];
}

@OpenDto()
export class WaitingroomQuarantineParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    shellyIDs!: string[];
}
