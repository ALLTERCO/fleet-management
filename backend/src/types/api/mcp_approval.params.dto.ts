// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsString, Matches, Max, Min} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class McpApprovalRevokeParamsSchemaDto {
    @Field(IsString(), Matches(/^[0-9a-f]{64}$/)) id!: string;
}

export class McpRoutineModeGetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(256)) keyId!: string;
}

export class McpRoutineModeSetParamsSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(256)) keyId!: string;
    @Field(IsString(), IsIn(['enable', 'disable', 'block', 'unblock'])) action!:
        | 'enable'
        | 'disable'
        | 'block'
        | 'unblock';
    @Field(Optional(), IsInt(), Min(1), Max(100000)) durationMin?: number;
}
