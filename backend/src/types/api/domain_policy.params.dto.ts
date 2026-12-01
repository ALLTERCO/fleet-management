// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsBoolean, IsString} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class DomainPolicyScopeSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
}

export class DomainPolicySetSchemaDto {
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) orgId!: string;
    @Field(Optional(), IsBoolean()) userLoginMustBeDomain?: boolean;
    @Field(Optional(), IsBoolean()) validateOrgDomains?: boolean;
    @Field(Optional(), IsBoolean())
    smtpSenderAddressMatchesInstanceDomain?: boolean;
}

export class DomainPolicyGetInstanceSchemaDto {}

export class DomainPolicyInstanceSetSchemaDto {
    @Field(Optional(), IsBoolean()) userLoginMustBeDomain?: boolean;
    @Field(Optional(), IsBoolean()) validateOrgDomains?: boolean;
    @Field(Optional(), IsBoolean())
    smtpSenderAddressMatchesInstanceDomain?: boolean;
}
