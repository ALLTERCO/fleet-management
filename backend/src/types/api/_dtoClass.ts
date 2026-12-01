// Class-validator building blocks for RPC DTO classes, and the one adapter that
// turns a DTO class into the JSON Schema Describe and the generators publish.

import {Type} from 'class-transformer';
import {
    EQUALS,
    IsBoolean,
    IsInt,
    IsString,
    MAX,
    Matches,
    MIN,
    ValidateBy,
    ValidateIf,
    ValidateNested,
    type ValidationOptions,
    ValidationTypes,
    validateSync
} from 'class-validator';
import {
    JSONSchema,
    targetConstructorToSchema
} from 'class-validator-jsonschema';

import type {JsonSchema} from './_schema';

/** A DTO class: its instances are the DTO's TypeScript type. */
export type DtoClass<T extends object = object> = new () => T;

type Converters = NonNullable<
    NonNullable<
        Parameters<typeof targetConstructorToSchema>[1]
    >['additionalConverters']
>;
type ConverterMeta = Parameters<Extract<Converters[string], Function>>[0];

/** Constraint names of the custom validators below, as class-validator reports them. */
export const DTO_CONSTRAINT = {
    minLength: 'stringMinLength',
    maxLength: 'stringMaxLength',
    intOrNull: 'isIntOrNull',
    nullable: 'isNullable',
    format: 'format',
    minProperties: 'minProperties',
    maxProperties: 'maxProperties',
    maxBytes: 'maxBytes',
    oneOf: 'oneOf'
} as const;

/** The one key a union branch class declares: the value under test. */
export const ONE_OF_BRANCH_KEY = 'value';

const openDtos = new WeakSet<object>();
const explicitOpenDtos = new WeakSet<object>();
interface NestedField {
    child: () => DtoClass;
    each: boolean;
}

const nestedDtos = new WeakMap<object, Map<string, NestedField>>();
const unions = new WeakMap<object, Map<string, readonly DtoClass[]>>();
const keyOrders = new WeakMap<object, Map<string, readonly string[]>>();
const nullableFields = new WeakMap<object, Map<string, true>>();
const schemas = new WeakMap<object, JsonSchema>();

function propertyTable<V>(
    table: WeakMap<object, Map<string, V>>,
    target: object
): Map<string, V> {
    let entries = table.get(target);
    if (!entries) {
        entries = new Map();
        table.set(target, entries);
    }
    return entries;
}

function inherited<V>(
    table: WeakMap<object, Map<string, V>>,
    cls: object,
    key: string
): V | undefined {
    for (let c: object | null = cls; c; c = Object.getPrototypeOf(c)) {
        const value = table.get(c)?.get(key);
        if (value !== undefined) return value;
    }
    return undefined;
}

/** Several property decorators applied as one, for a field shape used more than once. */
export function Field(...decorators: PropertyDecorator[]): PropertyDecorator {
    return (target, key) => {
        for (const decorate of decorators) decorate(target, key);
    };
}

// JSONSchema() replaces what an earlier call set, so a field's keywords accumulate here.
const published = new WeakMap<object, Map<string, Record<string, unknown>>>();

function publish(
    target: object,
    key: string | symbol,
    keywords: Record<string, unknown>
): void {
    const merged = {
        ...propertyTable(published, target.constructor).get(String(key)),
        ...keywords
    };
    propertyTable(published, target.constructor).set(String(key), merged);
    JSONSchema(merged)(target, String(key));
}

/** The field's published description. */
export function Description(text: string): PropertyDecorator {
    return (target, key) => {
        publish(target, key, {description: text});
    };
}

/**
 * Schema keywords the field publishes but the validator never enforces
 * (`exclusiveMinimum`, `uniqueItems`, `title`): documentation only.
 */
export function PublishedOnly(
    keywords: Record<string, unknown>
): PropertyDecorator {
    return (target, key) => {
        publish(target, key, keywords);
    };
}

/**
 * Leaves undeclared keys allowed. The class publishes no additionalProperties,
 * or with `explicit` a trailing `additionalProperties: true`.
 */
export function OpenDto(options?: {explicit: true}): ClassDecorator {
    return (target) => {
        openDtos.add(target);
        if (options?.explicit) explicitOpenDtos.add(target);
    };
}

/** True unless the class is an @OpenDto: unknown keys are refused. */
export function isClosedDto(cls: DtoClass): boolean {
    return !openDtos.has(cls);
}

/** An optional key: skipped only when absent, so an explicit null is still checked. */
export function Optional(): PropertyDecorator {
    return ValidateIf((_object: object, value: unknown) => value !== undefined);
}

// class-validator's MinLength/MaxLength count a surrogate pair as one character;
// the published contract counts UTF-16 code units, as String.length does.
export function StringMinLength(
    min: number,
    options?: ValidationOptions
): PropertyDecorator {
    return ValidateBy(
        {
            name: DTO_CONSTRAINT.minLength,
            constraints: [min],
            validator: {
                validate: (value: unknown) =>
                    typeof value === 'string' && value.length >= min
            }
        },
        options
    );
}

export function StringMaxLength(
    max: number,
    options?: ValidationOptions
): PropertyDecorator {
    return ValidateBy(
        {
            name: DTO_CONSTRAINT.maxLength,
            constraints: [max],
            validator: {
                validate: (value: unknown) =>
                    typeof value === 'string' && value.length <= max
            }
        },
        options
    );
}

/** An integer or null, published as `type: ['integer', 'null']`. */
export function IsIntOrNull(): PropertyDecorator {
    return ValidateBy({
        name: DTO_CONSTRAINT.intOrNull,
        validator: {
            validate: (value: unknown) =>
                value === null ||
                (typeof value === 'number' && Number.isInteger(value))
        }
    });
}

/**
 * A field that may also be null, published as `type: [<type>, 'null']`. The
 * field's other rules apply only to a non-null value.
 */
export function Nullable(): PropertyDecorator {
    return (target, key) => {
        ValidateBy({
            name: DTO_CONSTRAINT.nullable,
            validator: {validate: () => true}
        })(target, key);
        propertyTable(nullableFields, target.constructor).set(
            String(key),
            true
        );
    };
}

function definedKeyCount(value: unknown): number {
    if (typeof value !== 'object' || value === null) return 0;
    return Object.values(value).filter((v) => v !== undefined).length;
}

/** Serialized size in bytes of an object or array value; other values have none. */
export function serializedBytes(value: unknown): number | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function isPlainObjectValue(value: unknown): boolean {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object with at least `min` keys that are not undefined. */
export function MinProperties(min: number): PropertyDecorator {
    return ValidateBy({
        name: DTO_CONSTRAINT.minProperties,
        constraints: [min],
        validator: {
            validate: (value: unknown) =>
                !isPlainObjectValue(value) || definedKeyCount(value) >= min
        }
    });
}

/** An object with at most `max` keys that are not undefined. */
export function MaxProperties(max: number): PropertyDecorator {
    return ValidateBy({
        name: DTO_CONSTRAINT.maxProperties,
        constraints: [max],
        validator: {
            validate: (value: unknown) =>
                !isPlainObjectValue(value) || definedKeyCount(value) <= max
        }
    });
}

/** An object or array whose JSON text is at most `max` bytes (UTF-8). */
export function MaxBytes(
    max: number,
    options?: ValidationOptions
): PropertyDecorator {
    return ValidateBy(
        {
            name: DTO_CONSTRAINT.maxBytes,
            constraints: [max],
            validator: {
                validate: (value: unknown) =>
                    (serializedBytes(value) ?? 0) <= max
            }
        },
        options
    );
}

/**
 * A string format (`uuid`, `date-time`, ...), published as `format`. The rule
 * itself is checked where the DTO is validated (dtoValidation).
 */
export function Format(format: string): PropertyDecorator {
    return ValidateBy({
        name: DTO_CONSTRAINT.format,
        constraints: [format],
        validator: {validate: () => true}
    });
}

function branchClass(decorate: PropertyDecorator): DtoClass {
    class OneOfBranch {}
    decorate(OneOfBranch.prototype, ONE_OF_BRANCH_KEY);
    return OneOfBranch;
}

function matchesBranch(cls: DtoClass, value: unknown): boolean {
    const instance = new cls();
    Reflect.set(instance, ONE_OF_BRANCH_KEY, value);
    return validateSync(instance, {forbidUnknownValues: false}).length === 0;
}

/**
 * A value that must match exactly one alternative, published as `oneOf`.
 * Each branch is the decorators of one alternative (use Field to group them).
 */
export function OneOf(...branches: PropertyDecorator[]): PropertyDecorator {
    const classes = branches.map(branchClass);
    return (target, key) => {
        ValidateBy({
            name: DTO_CONSTRAINT.oneOf,
            validator: {
                validate: (value: unknown) =>
                    classes.filter((cls) => matchesBranch(cls, value))
                        .length === 1
            }
        })(target, key);
        propertyTable(unions, target.constructor).set(String(key), classes);
    };
}

/** The branch classes of a @OneOf field, if the field is one. */
export function oneOfBranches(
    cls: object,
    key: string
): readonly DtoClass[] | undefined {
    return inherited(unions, cls, key);
}

/** A nested DTO (or, with `each`, an array of them). */
export function NestedDto(
    child: () => DtoClass,
    options?: ValidationOptions
): PropertyDecorator {
    return (target, key) => {
        ValidateNested(options)(target, key);
        Type(child)(target, key);
        propertyTable(nestedDtos, target.constructor).set(String(key), {
            child,
            each: options?.each === true
        });
    };
}

/** The DTO class a @NestedDto field holds, if the field is one. */
export function nestedDtoClass(
    cls: DtoClass,
    key: string
): DtoClass | undefined {
    return inherited(nestedDtos, cls, key)?.child();
}

/**
 * A string field described by a shared published schema: its validators are
 * read from that schema, and Describe keeps the schema's own key order.
 */
export function SharedStringField(schema: JsonSchema): PropertyDecorator {
    const {type, minLength, maxLength, pattern, description, ...rest} = schema;
    const unsupported = Object.keys(rest);
    if (type !== 'string' || unsupported.length > 0) {
        throw new Error(
            `SharedStringField supports string schemas only (got ${String(type)}; ${unsupported.join(', ')})`
        );
    }
    return (target, key) => {
        IsString()(target, key);
        if (minLength !== undefined) StringMinLength(minLength)(target, key);
        if (maxLength !== undefined) StringMaxLength(maxLength)(target, key);
        if (pattern !== undefined) Matches(new RegExp(pattern))(target, key);
        if (description !== undefined) Description(description)(target, key);
        propertyTable(keyOrders, target.constructor).set(
            String(key),
            Object.keys(schema)
        );
    };
}

/** The paging fields every buildListResponse answer has; subclasses declare `items`. */
export abstract class ListPageDto {
    @IsInt() total!: number;
    @IsInt() limit!: number;
    @IsInt() offset!: number;
    @IsBoolean() has_more!: boolean;
}

function firstConstraint(meta: ConverterMeta): unknown {
    const constraints: readonly unknown[] = meta.constraints;
    return constraints[0];
}

// Keywords the published contract carries, without the type the defaults add.
const CONVERTERS: Converters = {
    // The adapter inlines the nested DTO's own schema below.
    [ValidationTypes.NESTED_VALIDATION]: {},
    [MIN]: (meta) => ({minimum: Number(firstConstraint(meta))}),
    [MAX]: (meta) => ({maximum: Number(firstConstraint(meta))}),
    [EQUALS]: (meta) => ({const: firstConstraint(meta)}),
    [DTO_CONSTRAINT.minLength]: (meta) => ({
        minLength: Number(firstConstraint(meta))
    }),
    [DTO_CONSTRAINT.maxLength]: (meta) => ({
        maxLength: Number(firstConstraint(meta))
    }),
    [DTO_CONSTRAINT.intOrNull]: {type: ['integer', 'null']},
    // canonicalProperties widens the field's type below.
    [DTO_CONSTRAINT.nullable]: {},
    [DTO_CONSTRAINT.minProperties]: (meta) => ({
        minProperties: Number(firstConstraint(meta))
    }),
    [DTO_CONSTRAINT.maxProperties]: (meta) => ({
        maxProperties: Number(firstConstraint(meta))
    }),
    [DTO_CONSTRAINT.maxBytes]: (meta) => ({
        maxBytes: Number(firstConstraint(meta))
    }),
    [DTO_CONSTRAINT.format]: (meta) => ({
        format: String(firstConstraint(meta))
    }),
    // The adapter inlines each branch's own schema below.
    [DTO_CONSTRAINT.oneOf]: {}
};

// The key order the published schemas have always had.
const KEY_ORDER = [
    'additionalProperties',
    'const',
    'pattern',
    'minLength',
    'maxLength',
    'minimum',
    'maximum',
    'minItems',
    'maxItems',
    'description',
    'type',
    'enum',
    'items',
    'required',
    'properties'
];

function rank(order: readonly string[], key: string): number {
    const index = order.indexOf(key);
    return index === -1 ? order.length : index;
}

function sortKeys(
    node: Record<string, unknown>,
    order: readonly string[]
): Record<string, unknown> {
    const keys = Object.keys(node).sort(
        (a, b) => rank(order, a) - rank(order, b)
    );
    return Object.fromEntries(keys.map((key) => [key, node[key]]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonical(
    node: Record<string, unknown>,
    order: readonly string[] = KEY_ORDER
): Record<string, unknown> {
    const sorted = sortKeys(node, order);
    if (isRecord(sorted.items)) sorted.items = canonical(sorted.items);
    return sorted;
}

// A nested DTO's schema is inlined as published, already in its final order.
function inlineNested(
    node: Record<string, unknown>,
    nested: NestedField
): Record<string, unknown> {
    const child = dtoSchema(nested.child());
    if (!nested.each) return sortKeys({...node, ...child}, KEY_ORDER);
    // keywords an `each` rule put on the items (maxBytes) stay next to the nested schema
    const items = isRecord(node.items) ? node.items : {};
    return sortKeys(
        {...node, items: sortKeys({...items, ...child}, KEY_ORDER)},
        KEY_ORDER
    );
}

// Each branch's schema is its one declared property, as dtoSchema publishes it.
function inlineOneOf(
    node: Record<string, unknown>,
    branches: readonly DtoClass[]
): Record<string, unknown> {
    const oneOf = branches.map(
        (branch) => dtoSchema(branch).properties?.[ONE_OF_BRANCH_KEY] ?? {}
    );
    return canonical({...node, oneOf});
}

function canonicalProperties(
    cls: DtoClass,
    properties: Record<string, unknown>
): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(properties).map(([key, node]) => {
            if (!isRecord(node)) return [key, node];
            const nested = inherited(nestedDtos, cls, key);
            if (nested) return [key, inlineNested(node, nested)];
            const branches = oneOfBranches(cls, key);
            if (branches) return [key, inlineOneOf(node, branches)];
            const widened = inherited(nullableFields, cls, key)
                ? {...node, type: [node.type, 'null']}
                : node;
            return [key, canonical(widened, inherited(keyOrders, cls, key))];
        })
    );
}

/** The published JSON Schema of a DTO class, generated from its decorators. */
export function dtoSchema(cls: DtoClass): JsonSchema {
    const cached = schemas.get(cls);
    if (cached) return cached;
    const generated: Record<string, unknown> = {
        ...targetConstructorToSchema(cls, {additionalConverters: CONVERTERS})
    };
    const properties = isRecord(generated.properties)
        ? generated.properties
        : {};
    const schema: JsonSchema = {
        ...canonical({
            ...generated,
            ...(isClosedDto(cls) ? {additionalProperties: false} : {}),
            type: 'object',
            properties: canonicalProperties(cls, properties)
        }),
        ...(explicitOpenDtos.has(cls) ? {additionalProperties: true} : {})
    };
    schemas.set(cls, schema);
    return schema;
}
