// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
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
    Field,
    IsIntOrNull,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class LocationDeleteParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class LocationDeleteSubtreeParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class LocationGetParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
}

export class LocationListParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsIntOrNull()) parentLocationId?: number | null;
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'continent',
            'country',
            'region',
            'county',
            'city',
            'neighborhood',
            'campus',
            'site',
            'building',
            'office',
            'floor',
            'area',
            'room',
            'zone'
        ])
    )
    kind?:
        | 'continent'
        | 'country'
        | 'region'
        | 'county'
        | 'city'
        | 'neighborhood'
        | 'campus'
        | 'site'
        | 'building'
        | 'office'
        | 'floor'
        | 'area'
        | 'room'
        | 'zone';
    @Field(Optional(), IsBoolean()) rootsOnly?: boolean;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    query?: string;
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
    @Field(Optional(), IsBoolean()) includeEffective?: boolean;
}

export class LocationChildrenParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsInt(), Min(1), Max(1000)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(Optional(), IsBoolean()) includeSummary?: boolean;
    @Field(Optional(), IsBoolean()) includeEffective?: boolean;
}

export class LocationDescendantsParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
    @Field(Optional(), IsBoolean()) includeSelf?: boolean;
}

export class LocationPathParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsInt()) id!: number;
}

export class LocationListKindsParamsDto {}

export class LocationSearchPlacesParamsDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(200)) query!: string;
    @Field(Optional(), IsString(), Matches(/^[A-Z]{2}$/))
    biasCountryCode?: string;
    @Field(Optional(), IsInt(), Min(1), Max(25)) limit?: number;
    @Field(Optional(), IsString(), IsIn(['place', 'street'])) precision?:
        | 'place'
        | 'street';
}

export class LocationReverseGeocodeParamsDto {
    @Field(IsNumber(), Min(-90), Max(90)) lat!: number;
    @Field(IsNumber(), Min(-180), Max(180)) lng!: number;
    @Field(Optional(), IsString(), StringMinLength(2), StringMaxLength(35))
    language?: string;
}

export class LocationListCountriesParamsDto {}

export class LocationListRegionsParamsDto {
    @Field(IsString(), Matches(/^[A-Z]{2}$/)) countryCode!: string;
}

export class LocationBackfillGeoParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsInt(), Min(1), Max(50)) batchSize?: number;
    @Field(Optional(), IsBoolean()) forceRefresh?: boolean;
}

export class LocationBackfillGeographyParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsInt(), Min(1), Max(200)) batchSize?: number;
    @Field(Optional(), IsInt(), Min(0)) afterId?: number;
}

export class LocationSignalHeatmapParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class LocationSetAssignmentParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), IsIn(['device', 'entity', 'group'])) subjectType!:
        | 'device'
        | 'entity'
        | 'group';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    subjectId!: string;
    @Field(IsInt()) locationId!: number;
}

export class LocationRemoveAssignmentParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), IsIn(['device', 'entity', 'group'])) subjectType!:
        | 'device'
        | 'entity'
        | 'group';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    subjectId!: string;
}
