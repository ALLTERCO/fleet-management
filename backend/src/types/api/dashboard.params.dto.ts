// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsIn, IsInt, IsString, Matches, Min} from 'class-validator';

import {
    Description,
    Field,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class DashboardListParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardGetParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) id!: number;
}

@OpenDto()
export class DashboardGetSettingsParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) dashboardId!: number;
}

export class DashboardDeleteParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) id!: number;
}

@OpenDto()
export class DashboardUpdateItemSizeParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) dashboard!: number;
    @Field(IsInt(), Min(1)) itemId!: number;
    @Field(IsString()) size!: string;
}

@OpenDto()
export class DashboardRemoveItemParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) dashboard!: number;
    @Field(IsInt(), Min(1)) itemId!: number;
}

export class DashboardItemListParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) dashboardId!: number;
}

export class DashboardItemRemoveParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) dashboardId!: number;
    @Field(IsInt(), Min(1)) itemId!: number;
}

export class DashboardTemplateListParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'classic',
            'analytics',
            'overview',
            'energy',
            'environment',
            'control',
            'safety',
            'map'
        ])
    )
    dashboardType?:
        | 'classic'
        | 'analytics'
        | 'overview'
        | 'energy'
        | 'environment'
        | 'control'
        | 'safety'
        | 'map';
    @Field(Optional(), IsBoolean()) includeBuiltin?: boolean;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardTemplateGetParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[a-z0-9][a-z0-9_-]{0,119}$/)
    )
    key!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardTemplateDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[a-z0-9][a-z0-9_-]{0,119}$/)
    )
    key!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardGetDefaultParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardSetDefaultParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) id!: number;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardClearDefaultParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class DashboardPinParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) id!: number;
    @Field(Optional(), IsInt(), Min(0)) sortOrder?: number;
}

export class DashboardUnpinParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) id!: number;
}

export class DashboardExportParamsSchemaDto {
    @Field(IsInt(), Min(1), Description('Dashboard id')) id!: number;
    @Field(Optional(), IsString(), IsIn(['fm', 'grafana'])) format?:
        | 'fm'
        | 'grafana';
}
