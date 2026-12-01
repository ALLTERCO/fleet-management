// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsObject,
    IsString,
    Matches,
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

export class VirtualDeviceProfileValidateParamsSchemaRolesVisualDto {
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

export class VirtualDeviceProfileValidateParamsSchemaRolesDto {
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
        NestedDto(() => VirtualDeviceProfileValidateParamsSchemaRolesVisualDto)
    )
    visual?: VirtualDeviceProfileValidateParamsSchemaRolesVisualDto;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    metadata?: Record<string, unknown>;
}

export class VirtualDeviceProfileValidateParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        NestedDto(() => VirtualDeviceProfileValidateParamsSchemaRolesDto, {
            each: true
        })
    )
    roles!: VirtualDeviceProfileValidateParamsSchemaRolesDto[];
}

export class VirtualDeviceBindingValidateDraftParamsSchemaBindingsSourceDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    deviceExternalId!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*:\d+$/)
    )
    componentKey!: string;
    @Field(Optional(), IsString(), IsIn(['Virtual', 'BTHome', 'LNM']))
    dynamicCategory?: 'Virtual' | 'BTHome' | 'LNM';
}

export class VirtualDeviceBindingValidateDraftParamsSchemaBindingsVisualDto {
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

export class VirtualDeviceBindingValidateDraftParamsSchemaBindingsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*$/)
    )
    roleKey!: string;
    @Field(
        NestedDto(
            () => VirtualDeviceBindingValidateDraftParamsSchemaBindingsSourceDto
        )
    )
    source!: VirtualDeviceBindingValidateDraftParamsSchemaBindingsSourceDto;
    @Field(Optional(), IsString()) effectiveFrom?: string;
    @Field(
        Optional(),
        NestedDto(
            () => VirtualDeviceBindingValidateDraftParamsSchemaBindingsVisualDto
        )
    )
    visual?: VirtualDeviceBindingValidateDraftParamsSchemaBindingsVisualDto;
}

export class VirtualDeviceBindingValidateDraftParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(50),
        Matches(/^(?:vdev|blu)_[A-Za-z0-9_-]+$/)
    )
    externalId!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(100),
        NestedDto(
            () => VirtualDeviceBindingValidateDraftParamsSchemaBindingsDto,
            {each: true}
        )
    )
    bindings!: VirtualDeviceBindingValidateDraftParamsSchemaBindingsDto[];
}

export class VirtualDeviceBindingCreateParamsSchemaSourceDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    deviceExternalId!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*:\d+$/)
    )
    componentKey!: string;
    @Field(Optional(), IsString(), IsIn(['Virtual', 'BTHome', 'LNM']))
    dynamicCategory?: 'Virtual' | 'BTHome' | 'LNM';
}

export class VirtualDeviceBindingCreateParamsSchemaVisualDto {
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

export class VirtualDeviceBindingCreateParamsSchemaDto {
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
    @Field(NestedDto(() => VirtualDeviceBindingCreateParamsSchemaSourceDto))
    source!: VirtualDeviceBindingCreateParamsSchemaSourceDto;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
    @Field(Optional(), IsString()) effectiveFrom?: string;
    @Field(
        Optional(),
        NestedDto(() => VirtualDeviceBindingCreateParamsSchemaVisualDto)
    )
    visual?: VirtualDeviceBindingCreateParamsSchemaVisualDto;
    @Field(Optional(), IsString(), StringMaxLength(500)) reason?: string;
}

export class VirtualDeviceBindingReplaceParamsSchemaSourceDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    deviceExternalId!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(80),
        Matches(/^[a-z][a-z0-9_]*:\d+$/)
    )
    componentKey!: string;
    @Field(Optional(), IsString(), IsIn(['Virtual', 'BTHome', 'LNM']))
    dynamicCategory?: 'Virtual' | 'BTHome' | 'LNM';
}

export class VirtualDeviceBindingReplaceParamsSchemaVisualDto {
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

export class VirtualDeviceBindingReplaceParamsSchemaDto {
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
    @Field(NestedDto(() => VirtualDeviceBindingReplaceParamsSchemaSourceDto))
    source!: VirtualDeviceBindingReplaceParamsSchemaSourceDto;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
    @Field(IsString(), StringMinLength(8), StringMaxLength(160))
    idempotencyKey!: string;
    @Field(Optional(), IsString()) effectiveFrom?: string;
    @Field(
        Optional(),
        NestedDto(() => VirtualDeviceBindingReplaceParamsSchemaVisualDto)
    )
    visual?: VirtualDeviceBindingReplaceParamsSchemaVisualDto;
    @Field(Optional(), IsString(), StringMaxLength(500)) reason?: string;
}
