// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {IsArray, IsInt, IsObject, IsString, Min} from 'class-validator';

import {
    Description,
    Field,
    Nullable,
    OpenDto,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class BthomeStartDiscoveryParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsInt(), Min(1)) duration?: number;
}

export class BthomeListDiscoveredParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeDeviceAddManualParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) mac!: string;
    @Field(Optional(), IsString()) name?: string;
    @Field(Optional(), IsString()) productName?: string;
    @Field(Optional(), IsString()) modelId?: string;
}

export class BthomeDeviceRemoveParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeDeviceGetKnownObjectsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeSensorPairParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) mac!: string;
    @Field(Optional(), IsString()) productName?: string;
    @Field(Optional(), IsString()) modelId?: string;
}

export class BthomeSensorDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeControlStartLearningParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    inputId!: number;
}

export class BthomeControlStopLearningParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeControlListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeControlGetLearningStateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeControlDeleteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        Optional(),
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id?: number;
}

export class BthomeGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeResetEncryptionCounterParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeDeviceGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeDeviceGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeSensorGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeSensorGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeControlGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeControlGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
}

export class BthomeControlEnumerateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BthomeDeviceRenameParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsString(), Nullable()) name!: string | null;
}

export class BthomeDeviceSetKeyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsString(), Nullable()) key!: string | null;
}

export class BthomeObjectListInfosParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsArray(), IsInt({each: true})) objIds?: number[];
}

@OpenDto({explicit: true})
export class BthomeSensorAddParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsString()) addr!: string;
    @Field(IsInt()) obj_id!: number;
    @Field(IsInt()) idx!: number;
    @Field(Optional(), IsString()) name?: string;
    @Field(Optional(), IsObject()) meta?: Record<string, unknown>;
}

export class BthomeSensorRenameParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsString(), Nullable()) name!: string | null;
}

export class BthomeSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class BthomeDeviceSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class BthomeSensorSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class BthomeControlSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class BthomeControlCreateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString()) output!: string;
    @Field(IsArray(), IsObject({each: true})) inputs!: Record<
        string,
        unknown
    >[];
}

export class BthomeControlUpdateParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsInt(),
        Min(0),
        Description('Component index on the device (0-based)')
    )
    id!: number;
    @Field(IsString()) output!: string;
    @Field(IsArray(), IsObject({each: true})) inputs!: Record<
        string,
        unknown
    >[];
}
