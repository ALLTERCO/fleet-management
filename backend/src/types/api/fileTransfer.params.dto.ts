// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsIn, IsInt, IsString, Max, Min} from 'class-validator';

import {Field, Optional, StringMaxLength, StringMinLength} from './_dtoClass';

export class FileTransferReadChunkParamsSchemaDto {
    @Field(
        IsString(),
        IsIn([
            'backup',
            'firmware_library',
            'firmware_temporary',
            'report_export',
            'audit_export',
            'email_asset',
            'visual_asset',
            'background',
            'profile_picture',
            'report_image',
            'floor_plan'
        ])
    )
    kind!:
        | 'backup'
        | 'firmware_library'
        | 'firmware_temporary'
        | 'report_export'
        | 'audit_export'
        | 'email_asset'
        | 'visual_asset'
        | 'background'
        | 'profile_picture'
        | 'report_image'
        | 'floor_plan';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    artifactId!: string;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
    @Field(Optional(), IsInt(), Min(1), Max(524288)) maxBytes?: number;
}
