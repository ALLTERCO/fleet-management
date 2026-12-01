// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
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
    Description,
    Field,
    Format,
    NestedDto,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class AssignmentListForSubjectParamsSchemaDto {
    @Field(IsString(), IsIn(['user', 'user_group'])) subjectType!:
        | 'user'
        | 'user_group';
    @Field(IsString(), StringMinLength(1)) subjectId!: string;
}

export class AssignmentListUnusedParamsSchemaDto {
    @Field(Optional(), IsInt(), Min(1), Max(3650)) thresholdDays?: number;
}

export class AssignmentCreateParamsSchemaScopeDto {
    @Field(Optional(), IsBoolean()) all?: boolean;
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    device_ids?: string[];
    @Field(Optional(), IsArray(), IsInt({each: true}), Min(1, {each: true}))
    location_ids?: number[];
    @Field(Optional(), IsArray(), IsInt({each: true}), Min(1, {each: true}))
    device_group_ids?: number[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    device_tags?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsInt({each: true}),
        Min(1, {each: true}),
        Description(
            'Grants access to dashboard layouts only. Device, group, location, tag, and telemetry permissions remain separate.'
        )
    )
    dashboard_ids?: number[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    plugin_keys?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    waiting_room_ids?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    configuration_keys?: string[];
    @Field(Optional(), IsArray(), IsInt({each: true}), Min(1, {each: true}))
    report_ids?: number[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    organization_ids?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    alert_ids?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    notification_ids?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    integration_keys?: string[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    automation_ids?: string[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(64, {each: true})
    )
    actions?: string[];
}

export class AssignmentCreateParamsSchemaDto {
    @Field(IsString(), IsIn(['user', 'user_group'])) subjectType!:
        | 'user'
        | 'user_group';
    @Field(IsString(), StringMinLength(1)) subjectId!: string;
    @Field(IsString(), Format('uuid')) personaId!: string;
    @Field(NestedDto(() => AssignmentCreateParamsSchemaScopeDto))
    scope!: AssignmentCreateParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(200),
        Nullable()
    )
    reason?: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(1000),
        Nullable()
    )
    comment?: string | null;
    @Field(Optional(), IsString(), Format('date-time'), Nullable()) expiresAt?:
        | string
        | null;
}

export class AssignmentDeleteParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class AssignmentListForPersonaParamsSchemaDto {
    @Field(IsString(), Format('uuid')) personaId!: string;
}
