// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {ArrayMinSize, IsArray, IsString} from 'class-validator';

import {
    Field,
    Format,
    Nullable,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

@OpenDto()
export class UserGroupListParamsSchemaDto {}

export class UserGroupGetParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class UserGroupCreateParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(128)) name!: string;
    @Field(Optional(), IsString(), StringMaxLength(512)) description?: string;
    @Field(Optional(), IsString(), Format('uuid'), Nullable()) parentGroupId?:
        | string
        | null;
}

export class UserGroupUpdateParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(128))
    name?: string;
    @Field(Optional(), IsString(), StringMaxLength(512), Nullable())
    description?: string | null;
    @Field(Optional(), IsString(), Format('uuid'), Nullable()) parentGroupId?:
        | string
        | null;
}

export class UserGroupDeleteParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class UserGroupListMembersParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
}

export class UserGroupAddMembersParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    userIds!: string[];
}

export class UserGroupRemoveMembersParamsSchemaDto {
    @Field(IsString(), Format('uuid')) id!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    userIds!: string[];
}
