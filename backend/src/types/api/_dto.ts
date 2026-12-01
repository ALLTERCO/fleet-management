// TypeBox builders for RPC DTOs. They only build schemas; rpc/validation.ts
// validates them, so error codes and generated docs stay as they are.

import {
    type ObjectOptions,
    type SchemaOptions,
    type TArray,
    type TBoolean,
    type TInteger,
    type TObject,
    type TProperties,
    type TSchema,
    type TUnsafe,
    Type
} from '@sinclair/typebox';

import type {JsonSchema} from './_schema';

/** A string limited to the listed values, emitted as `enum` (not `anyOf`). */
export function StringEnum<const T extends readonly string[]>(
    values: T,
    options: SchemaOptions = {}
): TUnsafe<T[number]> {
    return Type.Unsafe<T[number]>({
        type: 'string',
        enum: [...values],
        ...options
    });
}

/** An object that refuses unknown keys unless the options say otherwise. */
export function DtoObject<T extends TProperties>(
    properties: T,
    options: ObjectOptions = {}
): TObject<T> {
    return Type.Object(properties, {additionalProperties: false, ...options});
}

/** A plain JSON schema used inside a DTO, typed as `T`. */
export function JsonSchemaOf<T>(schema: JsonSchema): TUnsafe<T> {
    return Type.Unsafe<T>(schema);
}

/** The shape every buildListResponse answer has. */
export function ListResponseDto<T extends TSchema>(
    items: T
): TObject<{
    items: TArray<T>;
    total: TInteger;
    limit: TInteger;
    offset: TInteger;
    has_more: TBoolean;
}> {
    return DtoObject({
        items: Type.Array(items),
        total: Type.Integer(),
        limit: Type.Integer(),
        offset: Type.Integer(),
        has_more: Type.Boolean()
    });
}
