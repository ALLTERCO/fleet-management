// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsString} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class NotificationPolicyScopeSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
}

export class NotificationPolicySetSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(Optional(), IsBoolean()) passwordChange?: boolean;
}
