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
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

@OpenDto()
export class EnergySetPointOverrideParamsSchemaDto {
    @Field(IsNumber()) deviceId!: number;
    @Field(IsString(), StringMinLength(1), StringMaxLength(100))
    componentKey!: string;
    @Field(IsNumber(), Min(0), Max(31)) channel!: number;
    @Field(
        IsString(),
        IsIn([
            'power',
            'apparent_power',
            'reactive_power',
            'voltage',
            'current',
            'frequency',
            'power_factor',
            'total_power',
            'total_apparent_power',
            'total_current',
            'neutral_current',
            'total_act_energy',
            'total_act_ret_energy',
            'percentage',
            'temperature_c',
            'temperature_f',
            'volume_l',
            'volume_m3',
            'volume_returned_m3',
            'volume_storage_l',
            'volume_flow_m3h',
            'thermal_energy_kwh',
            'soc',
            'soh',
            'cycles',
            'charge_ah',
            'discharge_ah'
        ])
    )
    tag!:
        | 'power'
        | 'apparent_power'
        | 'reactive_power'
        | 'voltage'
        | 'current'
        | 'frequency'
        | 'power_factor'
        | 'total_power'
        | 'total_apparent_power'
        | 'total_current'
        | 'neutral_current'
        | 'total_act_energy'
        | 'total_act_ret_energy'
        | 'percentage'
        | 'temperature_c'
        | 'temperature_f'
        | 'volume_l'
        | 'volume_m3'
        | 'volume_returned_m3'
        | 'volume_storage_l'
        | 'volume_flow_m3h'
        | 'thermal_energy_kwh'
        | 'soc'
        | 'soh'
        | 'cycles'
        | 'charge_ah'
        | 'discharge_ah';
    @Field(
        IsString(),
        IsIn([
            'ac_mains',
            'dc_pv',
            'dc_battery',
            'dc_bus',
            'thermal',
            'gas',
            'unspecified'
        ])
    )
    electricalDomain!:
        | 'ac_mains'
        | 'dc_pv'
        | 'dc_battery'
        | 'dc_bus'
        | 'thermal'
        | 'gas'
        | 'unspecified';
}

export class EnergyApplyCommodityRepairParamsSchemaDto {
    @Field(IsInt(), Min(1)) previewId!: number;
    @Field(IsInt(), Min(1)) deviceId!: number;
}

@OpenDto()
export class EnergyGetResetAuditParamsSchemaDto {
    @Field(Optional(), IsNumber(), Description('Limit to one device'))
    deviceId?: number;
    @Field(
        Optional(),
        IsNumber(),
        Min(1),
        Max(365),
        Description('Only rows whose last reset is within this window')
    )
    windowDays?: number;
}

@OpenDto()
export class EnergyBaselineParamsSchemaDto {
    @Field(Optional(), IsString(), StringMinLength(1)) organizationId?: string;
    @Field(IsString(), StringMinLength(1)) shellyID!: string;
    @Field(Optional(), IsNumber(), Min(0), Max(31)) channel?: number;
    @Field(
        IsString(),
        IsIn([
            'total_act_energy',
            'total_act_ret_energy',
            'volume_l',
            'volume_m3',
            'thermal_energy_kwh',
            'power',
            'temperature',
            'humidity',
            'co2',
            'illuminance',
            'pressure',
            'moisture'
        ])
    )
    tag!:
        | 'total_act_energy'
        | 'total_act_ret_energy'
        | 'volume_l'
        | 'volume_m3'
        | 'thermal_energy_kwh'
        | 'power'
        | 'temperature'
        | 'humidity'
        | 'co2'
        | 'illuminance'
        | 'pressure'
        | 'moisture';
    @Field(
        Optional(),
        IsNumber(),
        Min(2),
        Max(26),
        Description('distinct local weeks a cell needs; server default 3')
    )
    minWeeks?: number;
    @Field(
        Optional(),
        IsString(),
        IsIn(['cool', 'mid', 'warm']),
        Description(
            'return the temperature-banded profile for this band instead of the plain one; bands are terciles of the window own temperature series, so they carry no absolute meaning'
        )
    )
    temperatureBand?: 'cool' | 'mid' | 'warm';
}

@OpenDto()
export class EnergyOvernightBaselineParamsSchemaDto {
    @Field(Optional(), IsString(), StringMinLength(1)) organizationId?: string;
    @Field(
        Optional(),
        IsInt(),
        Min(1),
        Description(
            "a location and every place under it; omitted reads the caller's whole reach"
        )
    )
    locationId?: number;
    @Field(
        Optional(),
        IsString(),
        Matches(/^([01]\d|2[0-3]):[0-5]\d$/),
        Description('local start of the night window; server default 00:00')
    )
    nightStart?: string;
    @Field(
        Optional(),
        IsString(),
        Matches(/^([01]\d|2[0-3]):[0-5]\d$/),
        Description(
            'local end of the night window, exclusive; server default 05:00. An end before the start crosses midnight'
        )
    )
    nightEnd?: string;
    @Field(
        Optional(),
        IsNumber(),
        Min(2),
        Max(26),
        Description('distinct local weeks a meter needs; server default 3')
    )
    minWeeks?: number;
}

export class EnergyListLogicalMeterMeaningHistoryParamsSchemaDto {
    @Field(IsInt(), Min(1)) meterId!: number;
    @Field(Optional(), IsInt(), Min(1), Max(100)) limit?: number;
    @Field(Optional(), IsInt(), Min(1)) beforeRevision?: number;
}

export class EnergyApplyLogicalMeterMeaningChangeParamsSchemaDto {
    @Field(IsInt(), Min(1)) previewId!: number;
    @Field(IsInt(), Min(1)) meterId!: number;
    @Field(IsInt(), Min(1)) expectedRevision!: number;
}

export class EnergyQueryParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

export class EnergyQueryParamsSchemaPricingDto {
    @Field(Optional(), IsInt(), Min(1), Max(2147483647)) tariffId?: number;
    @Field(Optional(), IsInt(), Min(1), Max(2147483647))
    exportTariffId?: number;
    @Field(
        Optional(),
        IsBoolean(),
        Description(
            'Return only the pricing summary: items stay empty and the energy rows are not read. Incomplete ranges are read as in the full answer.'
        )
    )
    summaryOnly?: boolean;
}

@OpenDto()
export class EnergyQueryParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 start'))
    from!: string;
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 end'))
    to!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        IsIn(
            [
                'total_act_energy',
                'total_act_ret_energy',
                'volume_l',
                'volume_m3',
                'volume_returned_m3',
                'thermal_energy_kwh',
                'power',
                'volume_flow_m3h',
                'volume_storage_l',
                'voltage',
                'current',
                'min_voltage',
                'max_voltage',
                'min_current',
                'max_current',
                'max_power',
                'min_power',
                'fund_act_energy',
                'fund_act_ret_energy',
                'lag_react_energy',
                'lead_react_energy',
                'max_apparent_power',
                'min_apparent_power',
                'max_neutral_current',
                'min_neutral_current',
                'apparent_power',
                'power_factor',
                'frequency',
                'total_power',
                'total_apparent_power',
                'total_current',
                'neutral_current',
                'soc',
                'soh',
                'cycles',
                'charge_ah',
                'discharge_ah'
            ],
            {each: true}
        )
    )
    tags!: (
        | 'total_act_energy'
        | 'total_act_ret_energy'
        | 'volume_l'
        | 'volume_m3'
        | 'volume_returned_m3'
        | 'thermal_energy_kwh'
        | 'power'
        | 'volume_flow_m3h'
        | 'volume_storage_l'
        | 'voltage'
        | 'current'
        | 'min_voltage'
        | 'max_voltage'
        | 'min_current'
        | 'max_current'
        | 'max_power'
        | 'min_power'
        | 'fund_act_energy'
        | 'fund_act_ret_energy'
        | 'lag_react_energy'
        | 'lead_react_energy'
        | 'max_apparent_power'
        | 'min_apparent_power'
        | 'max_neutral_current'
        | 'min_neutral_current'
        | 'apparent_power'
        | 'power_factor'
        | 'frequency'
        | 'total_power'
        | 'total_apparent_power'
        | 'total_current'
        | 'neutral_current'
        | 'soc'
        | 'soh'
        | 'cycles'
        | 'charge_ah'
        | 'discharge_ah'
    )[];
    @Field(
        Optional(),
        IsString(),
        IsIn(['electricity', 'water', 'gas', 'heat']),
        Description(
            'Commodity filter (electricity / water / gas / heat). Omitted returns all.'
        )
    )
    commodity?: 'electricity' | 'water' | 'gas' | 'heat';
    @Field(
        Optional(),
        IsString(),
        IsIn(['ac_mains', 'dc_pv', 'dc_battery', 'dc_bus']),
        Description(
            'Electrical-source filter (ac_mains / dc_*). Omitted returns all.'
        )
    )
    electricalSource?: 'ac_mains' | 'dc_pv' | 'dc_battery' | 'dc_bus';
    @Field(
        Optional(),
        IsString(),
        IsIn([
            '1 minute',
            '5 minutes',
            '15 minutes',
            '30 minutes',
            '1 hour',
            '6 hours',
            '12 hours',
            '1 day',
            '1 week',
            '1 month'
        ]),
        Description('Bucket interval — defaults to 1 day')
    )
    bucket?:
        | '1 minute'
        | '5 minutes'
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
        NestedDto(() => EnergyQueryParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: EnergyQueryParamsSchemaScopeDto;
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
        IsArray(),
        ArrayMaxSize(500),
        IsNumber({}, {each: true}),
        Description(
            'logical-meter ids — energy tags only; mutually exclusive with scope/devices'
        )
    )
    meterIds?: number[];
    @Field(Optional(), IsBoolean()) perDevice?: boolean;
    @Field(Optional(), IsBoolean()) perPhase?: boolean;
    @Field(Optional(), IsString(), StringMaxLength(64)) timezone?: string;
    @Field(
        Optional(),
        IsNumber(),
        Min(1),
        Max(50000),
        Description(
            'Page size. Omit to return the full set (up to server OOM ceiling); pagination applies only when set.'
        )
    )
    limit?: number;
    @Field(Optional(), IsNumber(), Min(0)) offset?: number;
    @Field(Optional(), IsString(), IsIn(['meter', 'role', 'kind', 'utility']))
    groupBy?: 'meter' | 'role' | 'kind' | 'utility';
    @Field(Optional(), IsBoolean()) totals?: boolean;
    @Field(
        Optional(),
        NestedDto(() => EnergyQueryParamsSchemaPricingDto),
        Description(
            'Server-side stored-tariff pricing. Device/channel assignments apply automatically; tariffId supplies an optional fallback.'
        )
    )
    pricing?: EnergyQueryParamsSchemaPricingDto;
}

export class EnergyCurrentParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

@OpenDto()
export class EnergyCurrentParamsSchemaDto {
    @Field(
        Optional(),
        NestedDto(() => EnergyCurrentParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: EnergyCurrentParamsSchemaScopeDto;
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
        IsArray(),
        ArrayMaxSize(500),
        IsNumber({}, {each: true}),
        Description('logical-meter ids — mutually exclusive with scope/devices')
    )
    meterIds?: number[];
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        Description(
            'component-key allowlist, e.g. switch:0 — applied per device'
        )
    )
    components?: string[];
    @Field(
        Optional(),
        IsString(),
        IsIn(['total', 'device', 'channel', 'meter']),
        Description('response granularity — defaults to total')
    )
    detail?: 'total' | 'device' | 'channel' | 'meter';
}

export class EnergyProjectionParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

@OpenDto()
export class EnergyProjectionParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), Description('ISO-8601 start'))
    from!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        Description('ISO-8601 period end — may be in the future')
    )
    to!: string;
    @Field(
        Optional(),
        NestedDto(() => EnergyProjectionParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: EnergyProjectionParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(500),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        Description('shellyID allowlist — mutually exclusive with scope')
    )
    devices?: string[];
    @Field(
        Optional(),
        IsString(),
        IsIn(['electricity', 'water', 'gas', 'heat'])
    )
    commodity?: 'electricity' | 'water' | 'gas' | 'heat';
    @Field(
        Optional(),
        IsString(),
        IsIn(['ac_mains', 'dc_pv', 'dc_battery', 'dc_bus'])
    )
    electricalSource?: 'ac_mains' | 'dc_pv' | 'dc_battery' | 'dc_bus';
    @Field(
        Optional(),
        IsNumber(),
        Description(
            "The caller's priced total for the observed part of the period"
        )
    )
    costSoFar?: number;
    @Field(Optional(), IsNumber(), Min(0)) baselineKWhPerDay?: number;
}
