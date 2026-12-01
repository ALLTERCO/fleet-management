// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    IsIn,
    IsInt,
    IsNumber,
    IsString,
    Matches,
    Max,
    Min
} from 'class-validator';

import {
    Field,
    Format,
    Nullable,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class GasZoneSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120)) name!: string;
    @Field(IsString(), Matches(/^[A-Za-z0-9_-]{1,64}$/))
    zoneKind!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    externalCode!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(64))
    timezone!: string;
    @Field(IsString(), Matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/))
    dayBoundary!: string;
}

export class GasProfileSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    deviceExternalId!: string;
    @Field(IsInt(), Min(0), Max(32767), Nullable()) channel!: number | null;
    @Field(IsInt(), Min(1)) pricingZoneId!: number;
    @Field(IsString(), IsIn(['m3', 'ft3', 'ccf'])) meteredUnit!:
        | 'm3'
        | 'ft3'
        | 'ccf';
    @Field(IsString(), IsIn(['kWh', 'therm', 'MMBtu', 'GJ'])) billedUnit!:
        | 'kWh'
        | 'therm'
        | 'MMBtu'
        | 'GJ';
    @Field(IsString(), IsIn(['corrected', 'uncorrected'])) volumeState!:
        | 'corrected'
        | 'uncorrected';
    @Field(
        IsString(),
        IsIn([
            'none',
            'statutory_constant',
            'altitude_formula',
            'zone_table',
            'computed_PZ',
            'computed_TPZ'
        ])
    )
    correctionMode!:
        | 'none'
        | 'statutory_constant'
        | 'altitude_formula'
        | 'zone_table'
        | 'computed_PZ'
        | 'computed_TPZ';
    @Field(
        Optional(),
        IsNumber(),
        PublishedOnly({exclusiveMinimum: 0}),
        Nullable()
    )
    correctionFactor?: number | null;
    @Field(
        Optional(),
        IsNumber(),
        PublishedOnly({exclusiveMinimum: 0}),
        Nullable()
    )
    metricFactor?: number | null;
    @Field(IsNumber(), PublishedOnly({exclusiveMinimum: 0}))
    energyDivisor!: number;
    @Field(IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/))
    effectiveFrom!: string;
    @Field(Optional(), IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/), Nullable())
    effectiveTo?: string | null;
    @Field(IsString(), StringMinLength(1), StringMaxLength(500))
    sourceReference!: string;
    @Field(
        Optional(),
        IsString(),
        StringMaxLength(500),
        Matches(/^\S(?:[\s\S]*\S)?$/)
    )
    unitOverrideReason?: string;
    @Field(Optional(), IsInt(), Min(1)) revision?: number;
}

export class GasCvSchemaDto {
    @Field(IsInt(), Min(1)) pricingZoneId!: number;
    @Field(IsString(), Matches(/^\d{4}-\d{2}-\d{2}$/))
    gasDay!: string;
    @Field(IsNumber(), PublishedOnly({exclusiveMinimum: 0})) value!: number;
    @Field(IsString(), IsIn(['MJ/m3', 'kWh/m3'])) unit!: 'MJ/m3' | 'kWh/m3';
    @Field(IsString(), IsIn(['none', 'quantity'])) weighting!:
        | 'none'
        | 'quantity';
    @Field(IsString(), IsIn(['none', 'truncate_0_1'])) roundingRule!:
        | 'none'
        | 'truncate_0_1';
    @Field(IsInt(), Min(1)) revision!: number;
    @Field(IsString(), Format('date-time')) publishedAt!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(500))
    sourceReference!: string;
}
