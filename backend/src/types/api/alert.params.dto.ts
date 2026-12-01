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
    Nullable,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class AlertRuleListKindsParamsSchemaDto {}

export class AlertRuleListMetricPathsParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID?: string;
}

export class AlertRuleListComponentPathsParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID?: string;
}

export class AlertRuleGetParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertRuleDeleteParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertRuleListTemplatesParamsSchemaDto {
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(32))
    category?: string;
}

export class AlertInstanceGetParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertInstanceAckParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsString(), StringMaxLength(500)) comment?: string;
}

export class AlertInstanceUnackParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertInstanceUnsilenceParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsString(), StringMaxLength(500)) comment?: string;
}

export class AlertInstanceResolveManualParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertAnnotationAppendParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) alertInstanceId!: number;
    @Field(IsString(), StringMinLength(1), StringMaxLength(2000)) body!: string;
}

export class AlertAnnotationListParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) alertInstanceId!: number;
}

export class AlertAnnotationEditParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(IsString(), StringMinLength(1), StringMaxLength(2000)) body!: string;
}

export class AlertAnnotationDeleteParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertRuleTemplateDeleteParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class AlertRuleListEligibleDevicesParamsSchemaDto {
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
        IsIn([
            'device_offline',
            'device_back_online',
            'battery_below',
            'smoke_alarm',
            'flood_alarm',
            'motion_detected',
            'component_threshold',
            'component_state',
            'firmware_operation_failed',
            'backup_operation_failed',
            'automation_run_failed',
            'grafana_alert',
            'heartbeat',
            'energy_consumption_threshold',
            'cost_budget_threshold',
            'record_incomplete',
            'approaching_new_peak',
            'rate_of_change',
            'stuck_sensor',
            'composite',
            'anomaly_band',
            'change_event',
            'device_event',
            'credential_expiring',
            'system_health'
        ])
    )
    kind!:
        | 'device_offline'
        | 'device_back_online'
        | 'battery_below'
        | 'smoke_alarm'
        | 'flood_alarm'
        | 'motion_detected'
        | 'component_threshold'
        | 'component_state'
        | 'firmware_operation_failed'
        | 'backup_operation_failed'
        | 'automation_run_failed'
        | 'grafana_alert'
        | 'heartbeat'
        | 'energy_consumption_threshold'
        | 'cost_budget_threshold'
        | 'record_incomplete'
        | 'approaching_new_peak'
        | 'rate_of_change'
        | 'stuck_sensor'
        | 'composite'
        | 'anomaly_band'
        | 'change_event'
        | 'device_event'
        | 'credential_expiring'
        | 'system_health';
    @Field(Optional(), IsObject()) config?: Record<string, unknown>;
}

export class AlertRuleCreateFromTemplateParamsSchemaScopeDto {
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(255, {each: true})
    )
    deviceIds?: string[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(255, {each: true})
    )
    componentIds?: string[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    groupIds?: number[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    locationIds?: number[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    tagIds?: number[];
}

export class AlertRuleCreateFromTemplateParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(64))
    templateKey!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128), Matches(/\S/))
    name!: string;
    @Field(NestedDto(() => AlertRuleCreateFromTemplateParamsSchemaScopeDto))
    scope!: AlertRuleCreateFromTemplateParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    destinationGroupIds?: number[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    destinationChannelIds?: number[];
    @Field(Optional(), IsBoolean()) enabled?: boolean;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(255),
        Nullable()
    )
    ownerUserId?: string | null;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    configOverride?: Record<string, unknown>;
    @Field(Optional(), IsString(), Nullable()) summaryTemplateOverride?:
        | string
        | null;
    @Field(Optional(), IsString(), Nullable()) messageTemplateOverride?:
        | string
        | null;
}

export class AlertInstanceGetManyParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(100),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    ids!: number[];
}

export class AlertInstanceSilenceParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(IsString(), StringMinLength(1)) until!: string;
    @Field(Optional(), IsString(), Nullable()) reason?: string | null;
}
