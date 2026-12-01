// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsString, Max, Min} from 'class-validator';

import {
    Field,
    Format,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class DeviceIngressEmptyParamsSchemaDto {}

export class DeviceIngressIdentityListParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        IsIn(['pending', 'active', 'disabled', 'quarantined', 'deleted'])
    )
    status?: 'pending' | 'active' | 'disabled' | 'quarantined' | 'deleted';
    @Field(
        Optional(),
        IsString(),
        IsIn(['certificate', 'direct_token', 'connector'])
    )
    securityModel?: 'certificate' | 'direct_token' | 'connector';
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'wss',
            'ws',
            'modbus_tcp',
            'ble',
            'cloud_api',
            'connector_internal'
        ])
    )
    transport?:
        | 'wss'
        | 'ws'
        | 'modbus_tcp'
        | 'ble'
        | 'cloud_api'
        | 'connector_internal';
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class DeviceIngressReleaseContestedIdParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    shellyID!: string;
}

export class DeviceIngressRejectionListParamsSchemaDto {
    @Field(Optional(), IsString(), IsIn(['fixable', 'blocked'])) severity?:
        | 'fixable'
        | 'blocked';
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
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class DeviceIngressIdentityGetParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class DeviceIngressCredentialListExpiringParamsSchemaDto {
    @Field(Optional(), IsInt(), Min(1), Max(3650)) days?: number;
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class DeviceIngressConnectionListParamsSchemaDto {
    @Field(Optional(), IsString(), Format('uuid')) identityId?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['accepted', 'waiting_room', 'rejected'])
    )
    result?: 'accepted' | 'waiting_room' | 'rejected';
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class DeviceIngressConnectionGetParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class DeviceIngressRotationListParamsSchemaDto {
    @Field(Optional(), IsString(), Format('uuid')) batchId?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['queued', 'sent', 'waiting', 'finalized', 'failed', 'cancelled'])
    )
    state?:
        | 'queued'
        | 'sent'
        | 'waiting'
        | 'finalized'
        | 'failed'
        | 'cancelled';
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}
