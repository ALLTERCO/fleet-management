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
    Min
} from 'class-validator';

import {
    Field,
    Format,
    MaxProperties,
    NestedDto,
    Nullable,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class EmissionFactorSpecSchemaDto {
    @Field(Optional(), IsInt(), Min(1)) id?: number;
    @Field(IsString(), IsIn(['electricity', 'water', 'gas', 'heat']))
    commodity!: 'electricity' | 'water' | 'gas' | 'heat';
    @Field(IsString(), StringMinLength(1), StringMaxLength(24))
    billedUnit!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    region!: string;
    @Field(IsString(), IsIn(['location_based', 'market_based', 'direct']))
    accountingBasis!: 'location_based' | 'market_based' | 'direct';
    @Field(IsString(), IsIn(['scope1', 'scope2', 'scope3'])) emissionsScope!:
        | 'scope1'
        | 'scope2'
        | 'scope3';
    @Field(IsNumber(), Min(0)) factorKgPerUnit!: number;
    @Field(IsString(), Format('date-time')) effectiveFrom!: string;
    @Field(Optional(), IsString(), Format('date-time'), Nullable())
    effectiveTo?: string | null;
    @Field(IsString(), StringMinLength(1), StringMaxLength(1000))
    sourceReference!: string;
    @Field(Optional(), IsInt(), Min(1)) revision?: number;
}

export class CarbonPriceSpecSchemaDto {
    @Field(Optional(), IsInt(), Min(1)) id?: number;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) name!: string;
    @Field(IsString(), IsIn(['shadow', 'fee', 'implicit', 'regulated']))
    priceType!: 'shadow' | 'fee' | 'implicit' | 'regulated';
    @Field(IsString(), IsIn(['scope1', 'scope2', 'scope3', 'all']))
    appliesToScope!: 'scope1' | 'scope2' | 'scope3' | 'all';
    @Field(IsString(), Matches(/^[A-Z]{3}$/)) currency!: string;
    @Field(IsNumber(), Min(0)) amountPerTonne!: number;
    @Field(IsString(), Format('date-time')) effectiveFrom!: string;
    @Field(Optional(), IsString(), Format('date-time'), Nullable())
    effectiveTo?: string | null;
    @Field(IsString(), StringMinLength(1), StringMaxLength(1000))
    sourceReference!: string;
    @Field(Optional(), IsInt(), Min(1)) revision?: number;
}

export class CarbonCalculateParamsSchemaDto {
    @Field(IsNumber(), Min(0)) quantity!: number;
    @Field(IsString(), IsIn(['electricity', 'water', 'gas', 'heat']))
    commodity!: 'electricity' | 'water' | 'gas' | 'heat';
    @Field(IsString(), StringMinLength(1), StringMaxLength(24))
    billedUnit!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    region!: string;
    @Field(IsString(), IsIn(['location_based', 'market_based', 'direct']))
    accountingBasis!: 'location_based' | 'market_based' | 'direct';
    @Field(Optional(), IsString(), IsIn(['scope1', 'scope2', 'scope3']))
    emissionsScope?: 'scope1' | 'scope2' | 'scope3';
    @Field(IsString(), Format('date-time')) from!: string;
    @Field(IsString(), Format('date-time')) to!: string;
    @Field(Optional(), IsInt(), Min(1)) dashboardId?: number;
    @Field(Optional(), IsBoolean()) includeCarbonPrice?: boolean;
    @Field(
        Optional(),
        IsString(),
        IsIn(['shadow', 'fee', 'implicit', 'regulated'])
    )
    carbonPriceType?: 'shadow' | 'fee' | 'implicit' | 'regulated';
}

export class CarbonCalculateBreakdownParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

export class CarbonCalculateBreakdownParamsSchemaDto {
    @Field(IsString(), Format('date-time')) from!: string;
    @Field(IsString(), Format('date-time')) to!: string;
    @Field(IsString(), IsIn(['15 minutes', '1 hour', '1 day', '1 month']))
    granularity!: '15 minutes' | '1 hour' | '1 day' | '1 month';
    @Field(
        Optional(),
        NestedDto(() => CarbonCalculateBreakdownParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: CarbonCalculateBreakdownParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(100),
        IsInt({each: true}),
        Min(1, {each: true}),
        PublishedOnly({uniqueItems: true})
    )
    locationIds?: number[];
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    timezone?: string;
    @Field(Optional(), IsInt(), Min(1)) dashboardId?: number;
}
