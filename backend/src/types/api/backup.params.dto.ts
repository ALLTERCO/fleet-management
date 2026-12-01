// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString, Matches} from 'class-validator';

import {Field, OpenDto, StringMaxLength, StringMinLength} from './_dtoClass';

@OpenDto()
export class BackupGetParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/^[\w.-]+$/)
    )
    id!: string;
}

@OpenDto()
export class BackupRenameParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/^[\w.-]+$/)
    )
    id!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(200)) name!: string;
}

@OpenDto()
export class BackupDeleteParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/^[\w.-]+$/)
    )
    id!: string;
}

@OpenDto()
export class BackupGetfileParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Matches(/^[\w.-]+$/)
    )
    id!: string;
}
