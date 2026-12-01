// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsString
} from 'class-validator';

import {
    Field,
    Format,
    NestedDto,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class PersonaListParamsSchemaDto {
    @Field(Optional(), IsBoolean()) includeSystem?: boolean;
}

export class PersonaGetParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class PersonaCreateParamsSchemaStatementsConditionMfaDto {
    @Field(Optional(), IsBoolean()) required?: boolean;
}

export class PersonaCreateParamsSchemaStatementsConditionIpDto {
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(64, {each: true})
    )
    cidrs?: string[];
}

export class PersonaCreateParamsSchemaStatementsConditionTimeWindowDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(32)) start!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(32)) end!: string;
}

export class PersonaCreateParamsSchemaStatementsConditionTimeDto {
    @Field(
        Optional(),
        NestedDto(
            () => PersonaCreateParamsSchemaStatementsConditionTimeWindowDto
        )
    )
    window?: PersonaCreateParamsSchemaStatementsConditionTimeWindowDto;
}

export class PersonaCreateParamsSchemaStatementsConditionDto {
    @Field(
        Optional(),
        NestedDto(() => PersonaCreateParamsSchemaStatementsConditionMfaDto)
    )
    mfa?: PersonaCreateParamsSchemaStatementsConditionMfaDto;
    @Field(
        Optional(),
        NestedDto(() => PersonaCreateParamsSchemaStatementsConditionIpDto)
    )
    ip?: PersonaCreateParamsSchemaStatementsConditionIpDto;
    @Field(
        Optional(),
        NestedDto(() => PersonaCreateParamsSchemaStatementsConditionTimeDto)
    )
    time?: PersonaCreateParamsSchemaStatementsConditionTimeDto;
}

export class PersonaCreateParamsSchemaStatementsDto {
    @Field(IsArray(), ArrayMinSize(1), IsString({each: true}))
    actions!: string[];
    @Field(Optional(), IsArray(), IsString({each: true}))
    not_actions?: string[];
    @Field(IsArray(), ArrayMinSize(1), IsString({each: true}))
    resource_types!: string[];
    @Field(Optional(), IsArray(), IsString({each: true}))
    not_resource_types?: string[];
    @Field(IsString(), IsIn(['Allow', 'Deny'])) effect!: 'Allow' | 'Deny';
    @Field(
        Optional(),
        NestedDto(() => PersonaCreateParamsSchemaStatementsConditionDto)
    )
    condition?: PersonaCreateParamsSchemaStatementsConditionDto;
}

export class PersonaCreateParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) key!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) name!: string;
    @Field(Optional(), IsString(), StringMaxLength(512)) description?: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        NestedDto(() => PersonaCreateParamsSchemaStatementsDto, {each: true})
    )
    statements!: PersonaCreateParamsSchemaStatementsDto[];
}

export class PersonaUpdateParamsSchemaStatementsConditionMfaDto {
    @Field(Optional(), IsBoolean()) required?: boolean;
}

export class PersonaUpdateParamsSchemaStatementsConditionIpDto {
    @Field(
        Optional(),
        IsArray(),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(64, {each: true})
    )
    cidrs?: string[];
}

export class PersonaUpdateParamsSchemaStatementsConditionTimeWindowDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(32)) start!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(32)) end!: string;
}

export class PersonaUpdateParamsSchemaStatementsConditionTimeDto {
    @Field(
        Optional(),
        NestedDto(
            () => PersonaUpdateParamsSchemaStatementsConditionTimeWindowDto
        )
    )
    window?: PersonaUpdateParamsSchemaStatementsConditionTimeWindowDto;
}

export class PersonaUpdateParamsSchemaStatementsConditionDto {
    @Field(
        Optional(),
        NestedDto(() => PersonaUpdateParamsSchemaStatementsConditionMfaDto)
    )
    mfa?: PersonaUpdateParamsSchemaStatementsConditionMfaDto;
    @Field(
        Optional(),
        NestedDto(() => PersonaUpdateParamsSchemaStatementsConditionIpDto)
    )
    ip?: PersonaUpdateParamsSchemaStatementsConditionIpDto;
    @Field(
        Optional(),
        NestedDto(() => PersonaUpdateParamsSchemaStatementsConditionTimeDto)
    )
    time?: PersonaUpdateParamsSchemaStatementsConditionTimeDto;
}

export class PersonaUpdateParamsSchemaStatementsDto {
    @Field(IsArray(), ArrayMinSize(1), IsString({each: true}))
    actions!: string[];
    @Field(Optional(), IsArray(), IsString({each: true}))
    not_actions?: string[];
    @Field(IsArray(), ArrayMinSize(1), IsString({each: true}))
    resource_types!: string[];
    @Field(Optional(), IsArray(), IsString({each: true}))
    not_resource_types?: string[];
    @Field(IsString(), IsIn(['Allow', 'Deny'])) effect!: 'Allow' | 'Deny';
    @Field(
        Optional(),
        NestedDto(() => PersonaUpdateParamsSchemaStatementsConditionDto)
    )
    condition?: PersonaUpdateParamsSchemaStatementsConditionDto;
}

export class PersonaUpdateParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    name?: string;
    @Field(Optional(), IsString(), StringMaxLength(512), Nullable())
    description?: string | null;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        NestedDto(() => PersonaUpdateParamsSchemaStatementsDto, {each: true})
    )
    statements?: PersonaUpdateParamsSchemaStatementsDto[];
}

export class PersonaDeleteParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}
