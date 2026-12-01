// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString} from 'class-validator';

import {
    Description,
    Field,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class DeviceKindSetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64))
    shellyID!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Description('Catalog kind id, or null to clear the classification'),
        Nullable()
    )
    kind!: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMaxLength(120),
        Description('Billing label; null clears it, omit to leave as-is'),
        Nullable()
    )
    costCenter?: string | null;
}
