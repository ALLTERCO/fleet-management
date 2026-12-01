// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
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
    Description,
    Field,
    MaxBytes,
    NestedDto,
    OpenDto,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class AutomationListParamsSchemaDto {
    @Field(Optional(), IsBoolean()) includeDisabled?: boolean;
    @Field(
        Optional(),
        IsString(),
        IsIn(['node_red']),
        Description(
            'Which runtime executes this automation. Today only node_red; a built-in engine is planned.'
        )
    )
    engine?: 'node_red';
}

export class AutomationReportActivityParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Matches(/^[A-Za-z0-9._:-]+$/)
    )
    flowId!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Matches(/^[A-Za-z0-9._:-]+$/)
    )
    nodeId!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Matches(/^[A-Za-z0-9._:-]+$/)
    )
    nodeType!: string;
    @Field(IsString(), IsIn(['run', 'error'])) kind!: 'run' | 'error';
    @Field(Optional(), IsString(), StringMaxLength(500)) message?: string;
}

export class AutomationGetActivityParamsSchemaDto {
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    flowId?: string;
}

export class AutomationGetStatusParamsSchemaDto {}

export class AutomationListEnginesParamsSchemaDto {}

export class AutomationGetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    flowId!: string;
}

export class AutomationGraphGetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    flowId!: string;
}

export class AutomationGraphReadPageParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    flowId!: string;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(Optional(), IsInt(), Min(1), Max(200)) limit?: number;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(256),
        Description(
            'Node-RED whole-graph revision. Update and delete reject a stale value instead of overwriting another editor.'
        )
    )
    expectedRevision?: string;
}

export class AutomationGraphDeleteParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    flowId!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(256),
        Description(
            'Node-RED whole-graph revision. Update and delete reject a stale value instead of overwriting another editor.'
        )
    )
    expectedRevision!: string;
}

export class AutomationSetEnabledParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    flowId!: string;
    @Field(IsBoolean()) enabled!: boolean;
}

export class AutomationDeleteParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128))
    flowId!: string;
}

@OpenDto({explicit: true})
export class AutomationGraphValidateParamsSchemaGraphNodesDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) id!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(256)) type!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    z?: string;
}

@OpenDto({explicit: true})
export class AutomationGraphValidateParamsSchemaGraphConfigsDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) id!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(256)) type!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    z?: string;
}

@OpenDto({explicit: true})
export class AutomationGraphValidateParamsSchemaGraphSubflowsNodesDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) id!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(256)) type!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    z?: string;
}

@OpenDto({explicit: true})
export class AutomationGraphValidateParamsSchemaGraphSubflowsConfigsDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) id!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(256)) type!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    z?: string;
}

export class AutomationGraphValidateParamsSchemaGraphSubflowsDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) id!: string;
    @Field(IsObject(), PublishedOnly({additionalProperties: true}))
    properties!: Record<string, unknown>;
    @Field(
        IsArray(),
        ArrayMaxSize(10000),
        NestedDto(
            () => AutomationGraphValidateParamsSchemaGraphSubflowsNodesDto,
            {each: true}
        ),
        MaxBytes(1000000, {each: true})
    )
    nodes!: AutomationGraphValidateParamsSchemaGraphSubflowsNodesDto[];
    @Field(
        IsArray(),
        ArrayMaxSize(10000),
        NestedDto(
            () => AutomationGraphValidateParamsSchemaGraphSubflowsConfigsDto,
            {each: true}
        ),
        MaxBytes(1000000, {each: true})
    )
    configs!: AutomationGraphValidateParamsSchemaGraphSubflowsConfigsDto[];
}

export class AutomationGraphValidateParamsSchemaGraphDto {
    @Field(
        IsObject(),
        PublishedOnly({additionalProperties: true}),
        Description(
            'Raw tab properties except id and type. Includes label, disabled, info, env and future Node-RED properties.'
        )
    )
    properties!: Record<string, unknown>;
    @Field(
        IsArray(),
        ArrayMaxSize(10000),
        NestedDto(() => AutomationGraphValidateParamsSchemaGraphNodesDto, {
            each: true
        }),
        MaxBytes(1000000, {each: true})
    )
    nodes!: AutomationGraphValidateParamsSchemaGraphNodesDto[];
    @Field(
        IsArray(),
        ArrayMaxSize(10000),
        NestedDto(() => AutomationGraphValidateParamsSchemaGraphConfigsDto, {
            each: true
        }),
        MaxBytes(1000000, {each: true})
    )
    configs!: AutomationGraphValidateParamsSchemaGraphConfigsDto[];
    @Field(
        IsArray(),
        ArrayMaxSize(1000),
        NestedDto(() => AutomationGraphValidateParamsSchemaGraphSubflowsDto, {
            each: true
        }),
        Description(
            'Subflow definitions. Managed only through flowId "global".'
        )
    )
    subflows!: AutomationGraphValidateParamsSchemaGraphSubflowsDto[];
}

export class AutomationGraphValidateParamsSchemaDto {
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    flowId?: string;
    @Field(
        NestedDto(() => AutomationGraphValidateParamsSchemaGraphDto),
        MaxBytes(5000000)
    )
    graph!: AutomationGraphValidateParamsSchemaGraphDto;
}
