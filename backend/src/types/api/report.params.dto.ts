// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsArray, IsInt, IsNumber, IsString, Min} from 'class-validator';

import {
    Field,
    MaxProperties,
    NestedDto,
    OpenDto,
    Optional,
    StringMinLength
} from './_dtoClass';

export class ReportGetReportParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) jobId!: string;
}

export class ReportCancelParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) jobId!: string;
}

export class ReportDeleteParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) jobId!: string;
}

export class ReportSuggestTimeShiftParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

@OpenDto()
export class ReportSuggestTimeShiftParamsSchemaDto {
    @Field(
        Optional(),
        NestedDto(() => ReportSuggestTimeShiftParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: ReportSuggestTimeShiftParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    devices?: string[];
    @Field(IsString()) from!: string;
    @Field(IsString()) to!: string;
    @Field(Optional(), IsInt(), Min(1)) dashboardId?: number;
    @Field(Optional(), IsNumber(), Min(0)) maxShiftableKWh?: number;
}
