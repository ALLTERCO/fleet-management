// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsString,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    Format,
    MaxProperties,
    NestedDto,
    Nullable,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class EnergySyncStatusParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

@OpenDto()
export class EnergySyncStatusParamsSchemaDto {
    @Field(
        Optional(),
        NestedDto(() => EnergySyncStatusParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: EnergySyncStatusParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    devices?: string[];
}

export class EnergyRejectedSyncBlocksParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

@OpenDto()
export class EnergyRejectedSyncBlocksParamsSchemaDto {
    @Field(
        Optional(),
        NestedDto(() => EnergyRejectedSyncBlocksParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: EnergyRejectedSyncBlocksParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    devices?: string[];
    @Field(Optional(), IsBoolean()) openOnly?: boolean;
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
}

export class EnergyListMeasurementPointsParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

@OpenDto()
export class EnergyListMeasurementPointsParamsSchemaDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        Description('single device — mutually exclusive with scope')
    )
    shellyID?: string;
    @Field(
        Optional(),
        NestedDto(() => EnergyListMeasurementPointsParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: EnergyListMeasurementPointsParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsBoolean(),
        Description('include already-assigned points — default true')
    )
    includeAssigned?: boolean;
}

@OpenDto()
export class EnergyListLogicalMetersParamsSchemaScopeDto {
    @Field(Optional(), IsNumber()) groupId?: number;
    @Field(Optional(), IsNumber()) locationId?: number;
}

@OpenDto()
export class EnergyListLogicalMetersParamsSchemaDto {
    @Field(
        Optional(),
        NestedDto(() => EnergyListLogicalMetersParamsSchemaScopeDto)
    )
    scope?: EnergyListLogicalMetersParamsSchemaScopeDto;
}

export class EnergyListLogicalMeterMeaningReviewQueueParamsSchemaCursorDto {
    @Field(IsNumber(), Min(0), Max(1)) confidence!: number;
    @Field(IsInt(), Min(1)) meterId!: number;
}

export class EnergyListLogicalMeterMeaningReviewQueueParamsSchemaDto {
    @Field(Optional(), IsInt(), Min(1), Max(100)) limit?: number;
    @Field(
        Optional(),
        NestedDto(
            () => EnergyListLogicalMeterMeaningReviewQueueParamsSchemaCursorDto
        )
    )
    cursor?: EnergyListLogicalMeterMeaningReviewQueueParamsSchemaCursorDto;
}

export class EnergyPreviewLogicalMeterMeaningChangeParamsSchemaDto {
    @Field(IsInt(), Min(1)) meterId!: number;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
    @Field(IsString(), Format('date-time')) effectiveFrom!: string;
    @Field(
        IsString(),
        IsIn([
            'grid',
            'pv',
            'battery',
            'generator',
            'ev_charge',
            'load',
            'aux',
            'supply',
            'production',
            'storage',
            'usage',
            'aux'
        ])
    )
    role!:
        | 'grid'
        | 'pv'
        | 'battery'
        | 'generator'
        | 'ev_charge'
        | 'load'
        | 'aux'
        | 'supply'
        | 'production'
        | 'storage'
        | 'usage'
        | 'aux';
    @Field(IsString(), StringMaxLength(200), Nullable()) kindId!: string | null;
    @Field(IsString(), StringMinLength(1), StringMaxLength(500))
    sourceReference!: string;
}
