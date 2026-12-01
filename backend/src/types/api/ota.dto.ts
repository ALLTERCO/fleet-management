// OTA.* RPC shapes. Each DTO class validates its params with class-validator
// and is, under the same name, its TypeScript type.

import {IsInt, IsString, Min} from 'class-validator';

import {SharedStringField, StringMaxLength, StringMinLength} from './_dtoClass';
import {SHELLY_ID_SCHEMA} from './_shared';

export class OtaShellyOnlyParamsDto {
    @SharedStringField(SHELLY_ID_SCHEMA) shellyID!: string;
}

export class OtaUpdateParamsDto {
    @SharedStringField(SHELLY_ID_SCHEMA) shellyID!: string;
    // Any url the device accepts; the device performs the fetch, not FM.
    @IsString() @StringMinLength(1) @StringMaxLength(4096) url!: string;
}

export class OtaStartParamsDto {
    @SharedStringField(SHELLY_ID_SCHEMA) shellyID!: string;
    @IsInt() @Min(1) size!: number;
}

export class OtaWriteParamsDto {
    @SharedStringField(SHELLY_ID_SCHEMA) shellyID!: string;
    @IsInt() @Min(0) offset!: number;
    @IsString() data!: string;
}

export class OtaDataParamsDto {
    @SharedStringField(SHELLY_ID_SCHEMA) shellyID!: string;
    @IsString() data!: string;
}
