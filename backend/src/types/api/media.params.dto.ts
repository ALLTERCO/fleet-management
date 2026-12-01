// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsInt, IsString, Max, Min} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class MediaBackgroundDeleteParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) fileName!: string;
}

export class MediaReportImageAssignParamsSchemaDto {
    @Field(IsString(), StringMinLength(1)) fileName!: string;
    @Field(IsString(), StringMinLength(1)) organizationId!: string;
}

export class MediaShellyOnlyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class MediaSetVolumeParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0), Max(10)) volume!: number;
}

export class MediaPutMediaParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(256))
    filename!: string;
    @Field(Optional(), IsString()) data?: string;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(Optional(), IsBoolean()) last?: boolean;
}

export class MediaPlayerWithIdParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MediaRadioPlayFavouriteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MediaRadioListFavouritesParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class MediaPlayerPlayRingtoneParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MediaPlayerPlayAudioClipParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MediaDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MediaReloadParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(256))
    name?: string;
}

export class MediaListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}
