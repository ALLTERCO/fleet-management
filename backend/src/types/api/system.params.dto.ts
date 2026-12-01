// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    IsArray,
    IsBoolean,
    IsInt,
    IsObject,
    IsString,
    Max,
    Min
} from 'class-validator';

import {Field, Optional, PublishedOnly, StringMinLength} from './_dtoClass';

export class SystemBootstrapParamsSchemaDto {}

export class SystemGetConnectionInspectorParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) connectionId!: string;
}

export class SystemGetModuleHistoryParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) name!: string;
    @Field(Optional(), IsInt(), Min(1)) windowSec?: number;
}

export class SystemDbWritesSetParamsSchemaDto {
    @Field(IsBoolean()) disabled!: boolean;
}

export class SystemObservabilitySetParamsSchemaDto {
    @Field(Optional(), IsInt(), Min(0), Max(3)) level?: number;
    @Field(Optional(), IsBoolean()) enabled?: boolean;
}

export class SystemLogSetLevelParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) category!: string;
    @Field(IsString(), StringMinLength(1)) level!: string;
}

export class SystemSubscribeParamsSchemaDto {
    @Field(IsArray(), IsString({each: true})) events!: string[];
    @Field(Optional(), IsObject(), PublishedOnly({additionalProperties: true}))
    options?: Record<string, unknown>;
    @Field(Optional(), IsString()) connectionId?: string;
    @Field(Optional(), IsString()) lastSeenStreamId?: string;
}

export class SystemUnsubscribeParamsSchemaDto {
    @Field(IsArray(), IsInt({each: true})) ids!: number[];
}
