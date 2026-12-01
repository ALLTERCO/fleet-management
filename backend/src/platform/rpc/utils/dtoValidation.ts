// Validates params against a DTO class with class-validator and reports the
// failures with today's field codes, paths, messages and order.

import {
    ARRAY_MAX_SIZE,
    ARRAY_MIN_SIZE,
    type ValidationError as ConstraintError,
    EQUALS,
    getMetadataStorage,
    IS_ARRAY,
    IS_BOOLEAN,
    IS_IN,
    IS_INT,
    IS_NUMBER,
    IS_OBJECT,
    IS_STRING,
    MATCHES,
    MAX,
    MIN,
    ValidationTypes,
    validateSync
} from 'class-validator';

import {
    DTO_CONSTRAINT,
    type DtoClass,
    isClosedDto,
    nestedDtoClass,
    ONE_OF_BRANCH_KEY,
    oneOfBranches,
    serializedBytes
} from '../../../types/api/_dtoClass';
import {
    typeOfValue,
    type ValidationCode,
    ValidationError,
    type ValidationFailure
} from '../types/validationFailure';

import type {JsonSchema} from '../../../types/api/_schema';

// Canonical UUID per RFC 4122 §3 (any version 1–5).
const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RFC3339_DATE_TIME_RE =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

// JSON Schema `format` keywords FM publishes. Returns an error string on
// mismatch (so caller pushes a 'format' failure) or null when valid.
// Unknown formats are intentionally ignored — per Draft-7 §7.2.1 they are
// advisory; we only enforce the ones we publish.
export function checkFormat(value: string, format: string): string | null {
    switch (format) {
        case 'uuid':
            return UUID_RE.test(value)
                ? null
                : 'must be a canonical UUID (RFC 4122)';
        case 'date-time': {
            if (!RFC3339_DATE_TIME_RE.test(value)) {
                return 'must be an RFC 3339 date-time';
            }
            const ms = Date.parse(value);
            if (Number.isNaN(ms)) return 'must be an ISO 8601 date-time';
            return null;
        }
        default:
            return null;
    }
}

/** What a method's params are checked against: a JSON Schema or a DTO class. */
export type ParamsSchema = JsonSchema | DtoClass;

export function isDtoClass(schema: ParamsSchema): schema is DtoClass {
    return typeof schema === 'function';
}

interface Rule {
    name: string;
    each: boolean;
    constraint: unknown;
    passes: (value: unknown) => boolean;
}

interface Field {
    key: string;
    optional: boolean;
    nullable?: boolean;
    format?: string;
    rules: Rule[];
    nested?: {cls: DtoClass; each: boolean};
    oneOf?: readonly DtoClass[];
}

// A failed type rule reports only itself, with the JSON type it expected.
const TYPE_OF_RULE: Readonly<Record<string, string>> = {
    [IS_STRING]: 'string',
    [IS_INT]: 'integer',
    [IS_NUMBER]: 'number',
    [IS_BOOLEAN]: 'boolean',
    [IS_ARRAY]: 'array',
    [IS_OBJECT]: 'object',
    [DTO_CONSTRAINT.intOrNull]: 'integer | null'
};

const CODE_OF_RULE: Readonly<Record<string, ValidationCode>> = {
    [EQUALS]: 'const',
    [IS_IN]: 'enum',
    [MIN]: 'min',
    [MAX]: 'max',
    [DTO_CONSTRAINT.minLength]: 'min_length',
    [DTO_CONSTRAINT.maxLength]: 'max_length',
    [MATCHES]: 'pattern',
    [ARRAY_MIN_SIZE]: 'min_items',
    [ARRAY_MAX_SIZE]: 'max_items',
    [DTO_CONSTRAINT.minProperties]: 'min_properties',
    [DTO_CONSTRAINT.maxProperties]: 'max_properties',
    [DTO_CONSTRAINT.maxBytes]: 'max_bytes'
};

// The order the JSON Schema walker has always reported one field's failures in.
const CODE_ORDER: readonly ValidationCode[] = [
    'const',
    'enum',
    'min',
    'max',
    'min_length',
    'max_length',
    'pattern',
    'min_items',
    'max_items',
    'min_properties',
    'max_properties',
    'max_bytes'
];

const plans = new WeakMap<DtoClass, Field[]>();

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildPlan(cls: DtoClass): Field[] {
    const storage = getMetadataStorage();
    const fields = new Map<string, Field>();
    for (const meta of storage.getTargetValidationMetadatas(
        cls,
        '',
        true,
        false
    )) {
        const key = meta.propertyName;
        let field = fields.get(key);
        if (!field) {
            field = {key, optional: false, rules: []};
            fields.set(key, field);
        }
        if (meta.type === ValidationTypes.CONDITIONAL_VALIDATION) {
            field.optional = true;
        } else if (meta.type === ValidationTypes.NESTED_VALIDATION) {
            const child = nestedDtoClass(cls, key);
            if (child) field.nested = {cls: child, each: meta.each};
        } else if (meta.type === ValidationTypes.CUSTOM_VALIDATION) {
            const [constraint] = storage.getTargetValidatorConstraints(
                meta.constraintCls
            );
            if (!constraint) continue;
            const name = constraint.name;
            // The union's own verdict and message come from its branches.
            if (name === DTO_CONSTRAINT.oneOf) {
                field.oneOf = oneOfBranches(cls, key);
                continue;
            }
            if (name === DTO_CONSTRAINT.format) {
                field.format = String(meta.constraints?.[0]);
                continue;
            }
            if (name === DTO_CONSTRAINT.nullable) {
                field.nullable = true;
                continue;
            }
            if (!(name in TYPE_OF_RULE) && !(name in CODE_OF_RULE)) {
                throw new Error(
                    `${cls.name}.${key}: constraint ${name} has no field code`
                );
            }
            const constraints: readonly unknown[] = meta.constraints ?? [];
            field.rules.push({
                name,
                each: meta.each,
                constraint: constraints[0],
                passes: (value) =>
                    constraint.instance.validate(value, {
                        value,
                        constraints: [...constraints],
                        targetName: cls.name,
                        object: {},
                        property: key
                    }) === true
            });
        }
    }
    return [...fields.values()];
}

function planOf(cls: DtoClass): Field[] {
    let plan = plans.get(cls);
    if (!plan) {
        plan = buildPlan(cls);
        plans.set(cls, plan);
    }
    return plan;
}

function messageOf(
    code: ValidationCode,
    constraint: unknown,
    value: unknown
): string {
    switch (code) {
        case 'const':
            return `must equal ${JSON.stringify(constraint)}`;
        case 'enum':
            return `must be one of ${JSON.stringify(constraint)}`;
        case 'min':
            return `must be >= ${String(constraint)}`;
        case 'max':
            return `must be <= ${String(constraint)}`;
        case 'min_length':
            return `must have at least ${String(constraint)} characters`;
        case 'max_length':
            return `must have at most ${String(constraint)} characters`;
        case 'pattern':
            return `must match pattern ${constraint instanceof RegExp ? constraint.source : String(constraint)}`;
        case 'min_items':
            return `must have at least ${String(constraint)} items`;
        case 'min_properties':
            return `must have at least ${String(constraint)} properties (minProperties)`;
        case 'max_properties':
            return `must have at most ${String(constraint)} properties (maxProperties)`;
        case 'max_bytes':
            return `must be at most ${String(constraint)} bytes when serialized (got ${serializedBytes(value)})`;
        default:
            return `must have at most ${String(constraint)} items`;
    }
}

/** One value's failed rules as today's failures: a type failure stands alone. */
function pushRuleFailures(
    failed: readonly Rule[],
    value: unknown,
    field: string,
    failures: ValidationFailure[],
    nullable = false
): boolean {
    const typeRule = failed.find((rule) => rule.name in TYPE_OF_RULE);
    if (typeRule) {
        failures.push({
            field,
            error: `expected ${TYPE_OF_RULE[typeRule.name]}${nullable ? ' | null' : ''}, got ${typeOfValue(value)}`,
            code: 'type'
        });
        return true;
    }
    const coded = failed.map((rule) => ({rule, code: CODE_OF_RULE[rule.name]}));
    coded.sort(
        (a, b) => CODE_ORDER.indexOf(a.code) - CODE_ORDER.indexOf(b.code)
    );
    for (const {rule, code} of coded) {
        failures.push({
            field,
            error: messageOf(code, rule.constraint, value),
            code
        });
    }
    return false;
}

function objectTypeFailure(value: unknown, field: string): ValidationFailure {
    return {
        field,
        error: `expected object, got ${typeOfValue(value)}`,
        code: 'type'
    };
}

function join(path: string, key: string): string {
    return path ? `${path}.${key}` : key;
}

function nestedTypeMatches(
    value: unknown,
    nested: NonNullable<Field['nested']>
): boolean {
    return nested.each ? Array.isArray(value) : isPlainObject(value);
}

function nestedTypeFailure(
    value: unknown,
    nested: NonNullable<Field['nested']>,
    path: string
): ValidationFailure {
    if (!nested.each) return objectTypeFailure(value, path);
    return {
        field: path,
        error: `expected array, got ${typeOfValue(value)}`,
        code: 'type'
    };
}

// Exactly one branch must pass; the message lists each failed branch's errors.
function reportOneOf(
    value: unknown,
    branches: readonly DtoClass[],
    path: string,
    failures: ValidationFailure[]
): void {
    let matches = 0;
    const branchErrors: string[] = [];
    for (const branch of branches) {
        const inner: ValidationFailure[] = [];
        collectObject({[ONE_OF_BRANCH_KEY]: value}, branch, '', inner);
        if (inner.length === 0) matches++;
        else
            branchErrors.push(inner.map((failure) => failure.error).join('; '));
    }
    if (matches === 1) return;
    failures.push({
        field: path,
        error:
            matches === 0
                ? `must match exactly one of: ${branchErrors.join(' | ')}`
                : `matched ${matches} alternatives; oneOf requires exactly one`,
        code: 'one_of'
    });
}

function reportField(
    value: unknown,
    field: Field,
    error: ConstraintError | undefined,
    path: string,
    failures: ValidationFailure[]
): void {
    if (value === null && field.nullable) return;
    // A nested value of the wrong type reports only its type, as the schema walker does.
    if (field.nested && !nestedTypeMatches(value, field.nested)) {
        failures.push(nestedTypeFailure(value, field.nested, path));
        return;
    }
    const failedNames = new Set(Object.keys(error?.constraints ?? {}));
    const isArray = Array.isArray(value);
    // class-validator applies an `each` rule to the value itself when it is no array.
    const own = [
        ...field.rules.filter((rule) => !rule.each),
        ...field.rules.filter((rule) => rule.each && !isArray)
    ].filter((rule) => failedNames.has(rule.name));
    if (pushRuleFailures(own, value, path, failures, field.nullable)) return;
    if (field.format !== undefined && typeof value === 'string') {
        const formatError = checkFormat(value, field.format);
        if (formatError) {
            failures.push({field: path, error: formatError, code: 'format'});
        }
    }
    if (isArray) {
        const eachRules = field.rules.filter(
            (rule) => rule.each && failedNames.has(rule.name)
        );
        reportItems(value, eachRules, field.nested, path, failures);
    } else if (field.nested) {
        collectObject(value, field.nested.cls, path, failures);
    }
    if (field.oneOf) reportOneOf(value, field.oneOf, path, failures);
}

// Item by item, as the schema walker goes: a nested item of the wrong type
// reports only its type; otherwise its own rules, then its fields.
function reportItems(
    items: readonly unknown[],
    eachRules: readonly Rule[],
    nested: Field['nested'],
    path: string,
    failures: ValidationFailure[]
): void {
    const cls = nested?.each ? nested.cls : undefined;
    items.forEach((item, index) => {
        const itemPath = `${path}[${index}]`;
        if (!cls || isPlainObject(item)) {
            pushRuleFailures(
                eachRules.filter((rule) => !rule.passes(item)),
                item,
                itemPath,
                failures
            );
        }
        if (cls) collectObject(item, cls, itemPath, failures);
    });
}

// Only declared keys reach the instance, so an input key such as `__proto__`
// or `constructor` cannot change what class-validator checks.
function declaredInstance(
    input: Record<string, unknown>,
    cls: DtoClass,
    plan: readonly Field[]
): object {
    const instance = new cls();
    for (const {key} of plan) {
        if (input[key] !== undefined) {
            Reflect.set(instance, key, input[key]);
        }
    }
    return instance;
}

// Today's failure order: required, unknown keys (input key order), then fields.
function collectObject(
    value: unknown,
    cls: DtoClass,
    path: string,
    failures: ValidationFailure[]
): void {
    if (!isPlainObject(value)) {
        failures.push(objectTypeFailure(value, path || '(root)'));
        return;
    }
    const plan = planOf(cls);
    // Nested DTOs are walked here, not by class-validator, so nested plain
    // objects need no class-transformer conversion.
    const errors = validateSync(declaredInstance(value, cls, plan), {
        forbidUnknownValues: false,
        validationError: {target: false, value: false}
    });
    const byKey = new Map(errors.map((error) => [error.property, error]));
    for (const field of plan) {
        if (!field.optional && value[field.key] === undefined) {
            failures.push({
                field: join(path, field.key),
                error: 'required',
                code: 'required'
            });
        }
    }
    if (isClosedDto(cls)) {
        const declared = new Set(plan.map((field) => field.key));
        for (const key of Object.keys(value)) {
            if (value[key] !== undefined && !declared.has(key)) {
                failures.push({
                    field: join(path, key),
                    error: 'unexpected property (additionalProperties is false)',
                    code: 'additional_property'
                });
            }
        }
    }
    for (const field of plan) {
        const fieldValue = value[field.key];
        if (fieldValue === undefined) continue;
        reportField(
            fieldValue,
            field,
            byKey.get(field.key),
            join(path, field.key),
            failures
        );
    }
}

/** The validated params (the caller's object), or today's ValidationError. */
export function validateDto<T>(params: unknown, cls: DtoClass): T {
    const input = params ?? {};
    const failures: ValidationFailure[] = [];
    collectObject(input, cls, '', failures);
    if (failures.length > 0) throw new ValidationError(failures);
    return input as T;
}
