// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsObject,
    IsString,
    Matches,
    Max,
    Min
} from 'class-validator';

import {
    Field,
    MaxBytes,
    MaxProperties,
    NestedDto,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class VirtualDeviceGetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
}

export class VirtualDeviceDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
    @Field(Optional(), IsString(), IsIn(['tombstone', 'purge'])) retention?:
        | 'tombstone'
        | 'purge';
}

export class VirtualDeviceExtractionPreviewParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    hostExternalId!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*:\d+$/)
    )
    sourceKey!: string;
}

export class VirtualDeviceExtractionReplacementPreviewParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    externalId!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    newHostExternalId!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*:\d+$/)
    )
    newSourceKey!: string;
}

export class VirtualDeviceBindingListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
}

export class VirtualDeviceBindingRetireParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(
        IsString(),
        Matches(
            /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
        )
    )
    bindingId!: string;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
    @Field(Optional(), IsString()) effectiveTo?: string;
    @Field(Optional(), IsString(), StringMaxLength(500)) reason?: string;
}

export class VirtualDeviceHistoryReadProvenanceParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    roleKey!: string;
    @Field(IsString()) from!: string;
    @Field(IsString()) to!: string;
    @Field(Optional(), IsInt(), Min(1), Max(2000000)) limit?: number;
}

export class VirtualDeviceHistoryBackfillParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    roleKey!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(100)) field!: string;
    @Field(IsString()) from!: string;
    @Field(IsString()) to!: string;
    @Field(Optional(), IsInt(), Min(1), Max(1000000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0), Max(10000000)) cursor?: number;
}

export class VirtualDeviceReplacementReportParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    roleKey?: string;
    @Field(Optional(), IsString()) from?: string;
    @Field(Optional(), IsString()) to?: string;
    @Field(Optional(), IsInt(), Min(1), Max(10000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class BluetoothPromoteFromGatewayParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    gatewayExternalId!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*:\d+$/)
    )
    componentKey!: string;
    @Field(Optional(), IsBoolean()) makePrimary?: boolean;
}

export class BluetoothDeviceGetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
}

export class BluetoothDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(Optional(), IsString(), IsIn(['tombstone', 'purge'])) retention?:
        | 'tombstone'
        | 'purge';
    @Field(Optional(), IsBoolean()) unpairFromGateway?: boolean;
    @Field(Optional(), IsBoolean()) ignoreGatewayErrors?: boolean;
}

export class BluetoothTransportListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
}

export class BluetoothTransportSetPrimaryParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(
        IsString(),
        Matches(
            /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
        )
    )
    transportId!: string;
}

export class BluetoothKeySetRefParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    keyRef!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(500))
    reason?: string;
}

export class BluetoothKeyClearParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(500))
    reason?: string;
}

export class VirtualDeviceProfileCreateParamsSchemaRolesVisualDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/\S/)
    )
    displayName?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(80))
    icon?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['primary', 'secondary', 'control', 'diagnostic', 'hidden'])
    )
    slot?: 'primary' | 'secondary' | 'control' | 'diagnostic' | 'hidden';
    @Field(
        Optional(),
        IsString(),
        IsIn(['line', 'area', 'bar', 'step', 'state', 'none'])
    )
    chart?: 'line' | 'area' | 'bar' | 'step' | 'state' | 'none';
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    format?: Record<string, unknown>;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    alertDefaults?: Record<string, unknown>;
}

export class VirtualDeviceProfileCreateParamsSchemaRolesDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    roleKey!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128), Matches(/\S/))
    label!: string;
    @Field(IsString(), IsIn(['boolean', 'number', 'string', 'event', 'json']))
    valueType!: 'boolean' | 'number' | 'string' | 'event' | 'json';
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(32))
    unit?: string;
    @Field(Optional(), IsBoolean()) writable?: boolean;
    @Field(Optional(), IsBoolean()) required?: boolean;
    @Field(IsString(), IsIn(['linked', 'materialized', 'derived', 'live_only']))
    historyMode!: 'linked' | 'materialized' | 'derived' | 'live_only';
    @Field(
        Optional(),
        NestedDto(() => VirtualDeviceProfileCreateParamsSchemaRolesVisualDto)
    )
    visual?: VirtualDeviceProfileCreateParamsSchemaRolesVisualDto;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    metadata?: Record<string, unknown>;
}

export class VirtualDeviceProfileCreateParamsSchemaMetadataDefaultVisualDto {
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(80))
    icon?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(80))
    accent?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[A-Za-z0-9_.-]+$/)
    )
    imageModel?: string;
}

export class VirtualDeviceProfileCreateParamsSchemaMetadataDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    categoryKey?: string;
    @Field(
        Optional(),
        NestedDto(
            () => VirtualDeviceProfileCreateParamsSchemaMetadataDefaultVisualDto
        )
    )
    defaultVisual?: VirtualDeviceProfileCreateParamsSchemaMetadataDefaultVisualDto;
}

export class VirtualDeviceProfileCreateParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    key!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128), Matches(/\S/))
    name!: string;
    @Field(Optional(), IsInt(), Min(1)) version?: number;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        NestedDto(() => VirtualDeviceProfileCreateParamsSchemaRolesDto, {
            each: true
        })
    )
    roles!: VirtualDeviceProfileCreateParamsSchemaRolesDto[];
    @Field(
        Optional(),
        NestedDto(() => VirtualDeviceProfileCreateParamsSchemaMetadataDto),
        MaxProperties(16)
    )
    metadata?: VirtualDeviceProfileCreateParamsSchemaMetadataDto;
}

export class VirtualDeviceProfileUpdateParamsSchemaMetadataDefaultVisualDto {
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(80))
    icon?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(80))
    accent?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[A-Za-z0-9_.-]+$/)
    )
    imageModel?: string;
}

export class VirtualDeviceProfileUpdateParamsSchemaMetadataDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    categoryKey?: string;
    @Field(
        Optional(),
        NestedDto(
            () => VirtualDeviceProfileUpdateParamsSchemaMetadataDefaultVisualDto
        )
    )
    defaultVisual?: VirtualDeviceProfileUpdateParamsSchemaMetadataDefaultVisualDto;
}

export class VirtualDeviceProfileUpdateParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        Matches(
            /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
        )
    )
    profileId!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/\S/)
    )
    name?: string;
    @Field(
        Optional(),
        NestedDto(() => VirtualDeviceProfileUpdateParamsSchemaMetadataDto),
        MaxProperties(16)
    )
    metadata?: VirtualDeviceProfileUpdateParamsSchemaMetadataDto;
}
