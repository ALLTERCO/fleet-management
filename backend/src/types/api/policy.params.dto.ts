// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {ArrayMinSize, IsArray, IsIn, IsString, Matches} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class PolicyGetdefaultsParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
}

export class PolicyResetdefaultParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), IsIn(['standard', 'operational', 'critical', 'custom']))
    groupType!: 'standard' | 'operational' | 'critical' | 'custom';
    @Field(
        IsArray(),
        ArrayMinSize(1),
        IsString({each: true}),
        IsIn(['severityFloor', 'retentionDays', 'auditRetentionDays'], {
            each: true
        })
    )
    fields!: ('severityFloor' | 'retentionDays' | 'auditRetentionDays')[];
}
