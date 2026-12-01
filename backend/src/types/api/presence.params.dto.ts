// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsInt, IsObject, IsString, Min} from 'class-validator';

import {Field, StringMaxLength, StringMinLength} from './_dtoClass';

export class PresenceLiveTrackSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
}

export class PresenceSetSensorSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsBoolean()) enable!: boolean;
}

export class PresenceDeleteZoneSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class PresenceTiltCalibrateSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
}

export class PresenceGetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
}

export class PresenceGetStatusSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
}

export class PresenceSetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class PresenceAddZoneSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class PresenceZoneSetConfigSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(120))
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}
