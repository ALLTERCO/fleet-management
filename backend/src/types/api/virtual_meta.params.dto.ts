// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsString, Matches} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class VirtualMetaFetchParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class VirtualMetaClearParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(64),
        Matches(/^[a-z][a-z0-9_]*:\d+$/),
        Description(
            'Shelly component key in <type>:<id> form (e.g. boolean:200).'
        ),
        PublishedOnly({title: 'Component key'})
    )
    componentKey!: string;
    @Field(Optional(), IsBoolean()) clearGlyph?: boolean;
    @Field(Optional(), IsBoolean()) clearColor?: boolean;
    @Field(Optional(), IsBoolean()) clearGradient?: boolean;
    @Field(Optional(), IsBoolean()) clearMeasurement?: boolean;
    @Field(Optional(), IsBoolean()) clearPromoted?: boolean;
    @Field(Optional(), IsBoolean()) clearImage?: boolean;
}

export class VirtualMetaDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsString(),
        StringMinLength(3),
        StringMaxLength(64),
        Matches(/^[a-z][a-z0-9_]*:\d+$/),
        Description(
            'Shelly component key in <type>:<id> form (e.g. boolean:200).'
        ),
        PublishedOnly({title: 'Component key'})
    )
    componentKey!: string;
}
