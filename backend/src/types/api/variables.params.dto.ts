// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsString, Matches} from 'class-validator';

import {Field, OpenDto, StringMaxLength, StringMinLength} from './_dtoClass';

@OpenDto()
export class VariablesGetParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/)
    )
    key!: string;
}

@OpenDto()
export class VariablesSetParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/)
    )
    key!: string;
    @Field(IsString(), StringMaxLength(4096)) value!: string;
}

@OpenDto()
export class VariablesDeleteParamsDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/)
    )
    key!: string;
}
