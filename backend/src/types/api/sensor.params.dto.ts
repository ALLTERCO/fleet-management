// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsString,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    MaxProperties,
    NestedDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class SensorQueryParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

export class SensorQueryParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 start'))
    from!: string;
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 end'))
    to!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(24, {each: true}),
        Description('Sensor kinds to read — one DB fan-out per kind')
    )
    kinds!: string[];
    @Field(
        Optional(),
        IsString(),
        IsIn(['internal', 'builtin', 'addon', 'blu', 'weather', 'virtual']),
        Description(
            'Reading-source filter — omit for every ambient source; pass "internal" for a device\'s own chip temperature'
        )
    )
    source?: 'internal' | 'builtin' | 'addon' | 'blu' | 'weather' | 'virtual';
    @Field(
        Optional(),
        NestedDto(() => SensorQueryParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: SensorQueryParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        Description('shellyID allowlist — mutually exclusive with scope')
    )
    devices?: string[];
    @Field(
        Optional(),
        IsString(),
        IsIn([
            '15 minutes',
            '30 minutes',
            '1 hour',
            '6 hours',
            '12 hours',
            '1 day',
            '1 week',
            '1 month'
        ]),
        Description(
            'Bucket interval, 15 minutes or coarser (sensor rows are stored in 15-minute steps) — defaults to 1 hour'
        )
    )
    bucket?:
        | '15 minutes'
        | '30 minutes'
        | '1 hour'
        | '6 hours'
        | '12 hours'
        | '1 day'
        | '1 week'
        | '1 month';
    @Field(
        Optional(),
        IsInt(),
        Min(1),
        Max(50000),
        Description(
            'Page size. Omit to return the full set (up to the server row ceiling); set to paginate.'
        )
    )
    limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class SensorEventsParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 start'))
    from!: string;
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 end'))
    to!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        Description('shellyID allowlist')
    )
    devices!: string[];
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(24),
        Description('Event kind filter — omit for every kind')
    )
    kind?: string;
    @Field(
        Optional(),
        IsInt(),
        Min(1),
        Max(20000),
        Description(
            'Page size — defaults to 5000 (events always page, unlike Energy.Query where an omitted limit means the full set)'
        )
    )
    limit?: number;
    @Field(
        Optional(),
        IsInt(),
        Min(0),
        Description('Row offset into the newest-first result')
    )
    offset?: number;
}
