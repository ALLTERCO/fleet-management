// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsString,
    Matches,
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

export class BillSetParamsSchemaDto {
    @Field(IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/))
    periodStart!: string;
    @Field(IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/))
    periodEnd!: string;
    @Field(IsNumber(), Min(0)) actualCost!: number;
    @Field(IsString(), Matches(/^[A-Z]{3}$/)) currency!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^\S(?:.{0,118}\S)?$/)
    )
    utilityAccountId?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^\S(?:.{0,118}\S)?$/)
    )
    meterIdentifier?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^\S(?:.{0,118}\S)?$/)
    )
    servicePointIdentifier?: string;
}

export class BillImportParamsSchemaBillsDto {
    @Field(IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/))
    periodStart!: string;
    @Field(IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/))
    periodEnd!: string;
    @Field(IsNumber(), Min(0)) actualCost!: number;
    @Field(IsString(), Matches(/^[A-Z]{3}$/)) currency!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^\S(?:.{0,118}\S)?$/)
    )
    utilityAccountId?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^\S(?:.{0,118}\S)?$/)
    )
    meterIdentifier?: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^\S(?:.{0,118}\S)?$/)
    )
    servicePointIdentifier?: string;
}

export class BillImportParamsSchemaDto {
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(500),
        NestedDto(() => BillImportParamsSchemaBillsDto, {each: true})
    )
    bills!: BillImportParamsSchemaBillsDto[];
}

export class BillQuoteParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

export class BillQuoteParamsSchemaChannelsDto {
    @Field(IsString(), StringMinLength(1)) device!: string;
    @Field(IsInt(), Min(0), Max(65535)) channel!: number;
}

export class BillQuoteParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) from!: string;
    @Field(IsString(), StringMinLength(1)) to!: string;
    @Field(IsString(), IsIn(['electricity', 'water', 'gas', 'heat']))
    commodity!: 'electricity' | 'water' | 'gas' | 'heat';
    @Field(
        Optional(),
        IsString(),
        IsIn(['kWh', 'm3', 'l', 'therm', 'MMBtu', 'GJ'])
    )
    billedUnit?: 'kWh' | 'm3' | 'l' | 'therm' | 'MMBtu' | 'GJ';
    @Field(
        Optional(),
        NestedDto(() => BillQuoteParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: BillQuoteParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    devices?: string[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMaxSize(2000),
        NestedDto(() => BillQuoteParamsSchemaChannelsDto, {each: true})
    )
    channels?: BillQuoteParamsSchemaChannelsDto[];
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(50),
        IsInt({each: true}),
        Min(1, {each: true}),
        Description(
            'Bill the connection these logical meters measure. Mutually exclusive with scope, devices and channels. One meter is one billing service point, so its contract charges apply; several are treated as an ambiguous scope.'
        )
    )
    meterIds?: number[];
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
            'Return a measured-usage series at this granularity (Energy.Query bucket vocabulary, 15 minutes and coarser). Omitted returns no series.'
        )
    )
    seriesBucket?:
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
        IsBoolean(),
        Description(
            'Also estimate the import cost avoided by self-consumed on-site generation. A labelled counterfactual, never a bill line.'
        )
    )
    avoidedImportCost?: boolean;
}
