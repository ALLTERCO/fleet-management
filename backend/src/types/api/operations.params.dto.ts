// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsString, Matches, Min} from 'class-validator';

import {
    Field,
    Format,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class OperationsGetPoliciesParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class OperationsGetPolicyRegistryParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class OperationsGetPolicySelectorCatalogParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        IsIn([
            'refrigeration',
            'coldChain',
            'parking',
            'irrigation',
            'pv',
            'italiaPoolChemistry',
            'italiaHotWater',
            'italiaNightFlow',
            'italiaPitch',
            'italiaSitePower',
            'italiaBreakerTrips'
        ])
    )
    family!:
        | 'refrigeration'
        | 'coldChain'
        | 'parking'
        | 'irrigation'
        | 'pv'
        | 'italiaPoolChemistry'
        | 'italiaHotWater'
        | 'italiaNightFlow'
        | 'italiaPitch'
        | 'italiaSitePower'
        | 'italiaBreakerTrips';
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
}

export class OperationsGetColdChainRecordVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    policyId!: string;
}

export class OperationsGetParkingOperationalVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) locationId!: number;
}

export class OperationsGetIrrigationVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    policyId!: string;
}

export class OperationsGetPvHealthVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    policyId!: string;
}

export class OperationsGetItaliaHotWaterVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) siteId!: number;
}

export class OperationsGetItaliaNightFlowVerdictsParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) siteId!: number;
}

export class OperationsGetItaliaPitchVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) pitchId!: number;
}

export class OperationsGetItaliaSitePowerVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) siteId!: number;
}

export class OperationsGetItaliaBreakerTripVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) pitchId!: number;
}

export class OperationsDeletePolicyParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        IsIn([
            'refrigeration',
            'coldChain',
            'parking',
            'irrigation',
            'pv',
            'italiaPoolChemistry',
            'italiaHotWater',
            'italiaNightFlow',
            'italiaPitch',
            'italiaSitePower',
            'italiaBreakerTrips'
        ])
    )
    family!:
        | 'refrigeration'
        | 'coldChain'
        | 'parking'
        | 'irrigation'
        | 'pv'
        | 'italiaPoolChemistry'
        | 'italiaHotWater'
        | 'italiaNightFlow'
        | 'italiaPitch'
        | 'italiaSitePower'
        | 'italiaBreakerTrips';
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    policyId!: string;
}

export class OperationsGetRefrigerationPeerHealthParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    policyId!: string;
    @Field(IsString(), Format('date-time')) from!: string;
    @Field(IsString(), Format('date-time')) to!: string;
}

export class OperationsGetItaliaPoolRegisterParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) siteId!: number;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    poolId!: string;
    @Field(IsString(), Format('date')) from!: string;
    @Field(IsString(), Format('date')) to!: string;
}

export class OperationsGetItaliaReopeningFlushVerdictParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) siteId!: number;
    @Field(IsString(), Format('date-time')) from!: string;
    @Field(IsString(), Format('date-time')) to!: string;
}

export class OperationsDeleteItaliaPoolRegisterEntryParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt(), Min(1)) siteId!: number;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    poolId!: string;
    @Field(IsString(), Format('date')) date!: string;
    @Field(
        IsString(),
        IsIn([
            'freeChlorine',
            'combinedChlorine',
            'temperature',
            'ph',
            'makeUpWaterMeter',
            'disinfectant',
            'samplingDate',
            'bathers'
        ])
    )
    entry!:
        | 'freeChlorine'
        | 'combinedChlorine'
        | 'temperature'
        | 'ph'
        | 'makeUpWaterMeter'
        | 'disinfectant'
        | 'samplingDate'
        | 'bathers';
}
