// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsInt,
    IsObject,
    IsString,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class MbrtuclientGetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MbrtuclientGetStatusParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
}

export class MbrtuclientSetConfigParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(IsObject()) config!: Record<string, unknown>;
}

export class MbrtuclientWriteRegsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(
        IsInt(),
        Min(1),
        Max(247),
        Description('Modbus slave address on the bus (1-247).'),
        PublishedOnly({title: 'Slave id (sid)'})
    )
    sid!: number;
    @Field(
        IsInt(),
        Min(0),
        Max(65535),
        Description('Register or coil offset (0-65535).'),
        PublishedOnly({title: 'Start address (addr)'})
    )
    addr!: number;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(123),
        IsInt({each: true}),
        Min(0, {each: true}),
        Max(65535, {each: true}),
        Description('1-123 16-bit unsigned integers.'),
        PublishedOnly({title: 'Values'})
    )
    values!: number[];
}

export class MbrtuclientWriteSingleParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(
        IsInt(),
        Min(1),
        Max(247),
        Description('Modbus slave address on the bus (1-247).'),
        PublishedOnly({title: 'Slave id (sid)'})
    )
    sid!: number;
    @Field(
        IsInt(),
        Min(0),
        Max(65535),
        Description('Register or coil offset (0-65535).'),
        PublishedOnly({title: 'Start address (addr)'})
    )
    addr!: number;
    @Field(
        IsInt(),
        Min(0),
        Max(65535),
        Description('Single 16-bit unsigned integer.'),
        PublishedOnly({title: 'Value'})
    )
    value!: number;
}

export class MbrtuclientWriteCoilsParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt(), Min(0)) id!: number;
    @Field(
        IsInt(),
        Min(1),
        Max(247),
        Description('Modbus slave address on the bus (1-247).'),
        PublishedOnly({title: 'Slave id (sid)'})
    )
    sid!: number;
    @Field(
        IsInt(),
        Min(0),
        Max(65535),
        Description('Register or coil offset (0-65535).'),
        PublishedOnly({title: 'Start address (addr)'})
    )
    addr!: number;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(2000),
        IsBoolean({each: true}),
        Description('1-2000 booleans.'),
        PublishedOnly({title: 'Coil values'})
    )
    values!: boolean[];
}
