// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsInt, IsString} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class DiscoveryAdmitDeviceParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) host!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(256))
    password?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    organizationId?: string;
    @Field(Optional(), IsInt()) groupId?: number;
}

export class DiscoveryProbeParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) host!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    organizationId?: string;
}
