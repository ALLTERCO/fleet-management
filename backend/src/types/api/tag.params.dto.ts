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
    Format,
    MaxBytes,
    MaxProperties,
    NestedDto,
    Nullable,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class TagDeleteParamsDto {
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

export class TagGetParamsDto {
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

export class TagListParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    query?: string;
    @Field(Optional(), IsString(), Matches(/^[a-z0-9][a-z0-9._-]{1,63}$/))
    key?: string;
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(
        Optional(),
        IsString(),
        IsIn(['key', 'name', 'createdAt', 'updatedAt'])
    )
    sortBy?: 'key' | 'name' | 'createdAt' | 'updatedAt';
    @Field(Optional(), IsString(), IsIn(['asc', 'desc'])) sortDir?:
        | 'asc'
        | 'desc';
}

export class TagListAssignmentsParamsDto {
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
        Optional(),
        IsString(),
        IsIn([
            'location',
            'group',
            'device',
            'entity',
            'alert_rule',
            'destination_group',
            'channel',
            'script'
        ])
    )
    subjectType?:
        | 'location'
        | 'group'
        | 'device'
        | 'entity'
        | 'alert_rule'
        | 'destination_group'
        | 'channel'
        | 'script';
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class TagCreateParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsString(), Matches(/^[a-z0-9][a-z0-9._-]{1,63}$/))
    key?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128), Matches(/\S/))
    name!: string;
    @Field(Optional(), IsString(), StringMaxLength(500), Nullable())
    description?: string | null;
    @Field(
        Optional(),
        IsString(),
        Matches(/^(#[0-9a-fA-F]{6}|[a-z][a-z0-9_-]{0,63})$/),
        Nullable()
    )
    color?: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/),
        Nullable()
    )
    icon?: string | null;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    metadata?: Record<string, unknown>;
    @Field(Optional(), IsString(), Format('uuid'), Nullable()) imageAssetId?:
        | string
        | null;
}

export class TagUpdateParamsPatchDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/\S/)
    )
    name?: string;
    @Field(Optional(), IsString(), StringMaxLength(500), Nullable())
    description?: string | null;
    @Field(
        Optional(),
        IsString(),
        Matches(/^(#[0-9a-fA-F]{6}|[a-z][a-z0-9_-]{0,63})$/),
        Nullable()
    )
    color?: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(80),
        Matches(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/),
        Nullable()
    )
    icon?: string | null;
    @Field(
        Optional(),
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        MaxProperties(100),
        MaxBytes(65536)
    )
    metadata?: Record<string, unknown>;
    @Field(Optional(), IsString(), Format('uuid'), Nullable()) imageAssetId?:
        | string
        | null;
}

export class TagUpdateParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(NestedDto(() => TagUpdateParamsPatchDto))
    patch!: TagUpdateParamsPatchDto;
}

export class TagAssignParamsSubjectsDto {
    @Field(
        IsString(),
        IsIn([
            'location',
            'group',
            'device',
            'entity',
            'alert_rule',
            'destination_group',
            'channel',
            'script'
        ])
    )
    subjectType!:
        | 'location'
        | 'group'
        | 'device'
        | 'entity'
        | 'alert_rule'
        | 'destination_group'
        | 'channel'
        | 'script';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    subjectId!: string;
}

export class TagAssignParamsDto {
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
        NestedDto(() => TagAssignParamsSubjectsDto, {each: true})
    )
    subjects!: TagAssignParamsSubjectsDto[];
}

export class TagUnassignParamsSubjectsDto {
    @Field(
        IsString(),
        IsIn([
            'location',
            'group',
            'device',
            'entity',
            'alert_rule',
            'destination_group',
            'channel',
            'script'
        ])
    )
    subjectType!:
        | 'location'
        | 'group'
        | 'device'
        | 'entity'
        | 'alert_rule'
        | 'destination_group'
        | 'channel'
        | 'script';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    subjectId!: string;
}

export class TagUnassignParamsDto {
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
        NestedDto(() => TagUnassignParamsSubjectsDto, {each: true})
    )
    subjects!: TagUnassignParamsSubjectsDto[];
}
