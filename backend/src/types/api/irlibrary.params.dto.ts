// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsObject,
    IsString,
    Matches,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    MaxBytes,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class IrlibraryListParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    query?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    brand?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    deviceType?: string;
    @Field(
        Optional(),
        IsString(),
        IsIn(['learned', 'import_irdb', 'import_flipper', 'manual'])
    )
    source?: 'learned' | 'import_irdb' | 'import_flipper' | 'manual';
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class IrlibraryCatalogListParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    query?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(120))
    brand?: string;
    @Field(Optional(), IsString(), StringMinLength(1), StringMaxLength(64))
    deviceType?: string;
    @Field(Optional(), IsInt(), Min(1), Max(500)) limit?: number;
    @Field(Optional(), IsInt(), Min(0)) offset?: number;
}

export class IrlibrarySaveParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(128), Matches(/\S/))
    name!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Nullable()
    )
    brand?: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Nullable()
    )
    deviceType?: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Nullable()
    )
    protocol?: string | null;
    @Field(
        IsObject(),
        MaxBytes(16384),
        Description(
            'Faithful IR code payload (IRDB row, Flipper signal, or device-read code).'
        )
    )
    payload!: Record<string, unknown>;
    @Field(Optional(), IsString(), IsIn(['learned', 'manual'])) source?:
        | 'learned'
        | 'manual';
    @Field(Optional(), IsString(), StringMaxLength(250), Nullable())
    sourceDetail?: string | null;
}

export class IrlibraryImportFileParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(255))
    filename!: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(524288),
        Description('File text (IRDB .csv or Flipper .ir).')
    )
    content!: string;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Nullable()
    )
    brand?: string | null;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(64),
        Nullable()
    )
    deviceType?: string | null;
    @Field(
        Optional(),
        IsBoolean(),
        Description('Parse and preview only; nothing is stored.')
    )
    dryRun?: boolean;
}

export class IrlibraryImportCatalogParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(20),
        IsString({each: true}),
        StringMinLength(1, {each: true}),
        StringMaxLength(200, {each: true}),
        Description('Catalog remote ids from CatalogList.')
    )
    ids!: string[];
    @Field(
        Optional(),
        IsBoolean(),
        Description('Parse and preview only; nothing is stored.')
    )
    dryRun?: boolean;
}

export class IrlibraryPushToDeviceParamsDto {
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Matches(/^[A-Za-z0-9._-]+$/)
    )
    organizationId?: string;
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(50),
        IsInt({each: true}),
        Min(1, {each: true})
    )
    entryIds!: number[];
    @Field(
        Optional(),
        IsInt(),
        Min(0),
        Description('Existing irdevice:N component to write codes into.')
    )
    irDeviceId?: number;
    @Field(
        Optional(),
        IsString(),
        StringMinLength(1),
        StringMaxLength(128),
        Description('Create a new irdevice with this name and push into it.')
    )
    createDeviceName?: string;
}
