// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsString, Min} from 'class-validator';

import {
    Field,
    MaxProperties,
    NestedDto,
    Optional,
    StringMinLength
} from './_dtoClass';

export class FleetMetricsParamsScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

export class FleetMetricsParamsDto {
    @Field(Optional(), IsString(), StringMinLength(1)) organizationId?: string;
    @Field(
        Optional(),
        NestedDto(() => FleetMetricsParamsScopeDto),
        MaxProperties(1)
    )
    scope?: FleetMetricsParamsScopeDto;
}
