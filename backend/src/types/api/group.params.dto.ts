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
    Max,
    Min
} from 'class-validator';

import {
    Field,
    IsIntOrNull,
    MaxBytes,
    MaxProperties,
    NestedDto,
    Nullable,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class GroupDeleteParamsDto {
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

export class GroupGetParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
}

export class GroupListParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsIntOrNull()) parentGroupId?: number | null;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    query?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['standard', 'operational', 'critical', 'custom'])
    )
    groupType?: 'standard' | 'operational' | 'critical' | 'custom';
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(
        Optional(),
        IsString(),
        IsIn(['name', 'groupType', 'createdAt', 'updatedAt'])
    )
    sortBy?: 'name' | 'groupType' | 'createdAt' | 'updatedAt';
    @Field(Optional(), IsString(), IsIn(['asc', 'desc'])) sortDir?:
        | 'asc'
        | 'desc';
}

export class GroupChildrenParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class GroupPathParamsDto {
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

export class GroupCreateParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128), Matches(/\S/))
    name!: string;
    @Field(Optional(), IsString(), StringMaxLength(500), Nullable())
    description?: string | null;
    @Field(
        Optional(),
        IsString(),
        IsIn(['standard', 'operational', 'critical', 'custom'])
    )
    groupType?: 'standard' | 'operational' | 'critical' | 'custom';
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    kind?: string;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    metadata?: Record<string, unknown>;
}

export class GroupListDeviceMembershipsParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(1000),
        IsInt({each: true})
    )
    ids?: number[];
}

export class GroupMembersParamsMembersDto {
    @Field(IsString(), IsIn(['device', 'entity', 'location'])) subjectType!:
        | 'device'
        | 'entity'
        | 'location';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    subjectId!: string;
}

export class GroupMembersParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(500),
        NestedDto(() => GroupMembersParamsMembersDto, {each: true})
    )
    members!: GroupMembersParamsMembersDto[];
}
