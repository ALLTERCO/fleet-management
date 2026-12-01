// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsString, Matches} from 'class-validator';

import {
    Field,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class KindListParamsSchemaDto {
    @Field(Optional(), IsString(), IsIn(['device', 'group', 'both']))
    appliesTo?: 'device' | 'group' | 'both';
}

export class KindCreateParamsSchemaDto {
    @Field(IsString(), Matches(/^[a-z][a-z0-9_-]{1,63}$/))
    slug!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(120)) name!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(40))
    category!: string;
    @Field(
        Optional(),
        IsString(),
        StringMaxLength(64),
        Matches(/^(fas? fa-|mdi mdi-)[a-z0-9-]+$/),
        Nullable()
    )
    icon?: string | null;
    @Field(IsString(), IsIn(['device', 'group', 'both'])) appliesTo!:
        | 'device'
        | 'group'
        | 'both';
}
