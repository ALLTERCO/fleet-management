import {isDeepStrictEqual} from 'node:util';

import {
    ValidationError,
    type ValidationFailure,
    validateParams
} from '../../../../platform/rpc/utils/validation';
import {CONFIGURATION_CATALOG} from '../utils/configurationCatalog';

import type {JsonSchema} from '../../../../types/api/_schema';
import type {
    ConfigurationCatalogComponent,
    ConfigurationValidationResult
} from '../../../../types/api/device';

type Issues = ValidationFailure[];
interface ConfigurationCommand {
    method: string;
    params: {config: Record<string, unknown>; id?: number};
}

export function configurationComponent(
    key: string
): ConfigurationCatalogComponent | undefined {
    const name = key.split(':')[0].toLowerCase();
    return CONFIGURATION_CATALOG.find(
        (component) =>
            component.key === name || component.aliases.includes(name)
    );
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function componentSchema(component: ConfigurationCatalogComponent): JsonSchema {
    const root: JsonSchema = {
        type: 'object',
        minProperties: 1,
        properties: {},
        additionalProperties: !component.reviewed
    };
    for (const field of component.fields) {
        if (field.schema.readOnly) continue;
        const segments = field.path.split('.');
        const last = segments.pop();
        let parent = root;
        for (const segment of segments) {
            parent.properties ??= {};
            parent.properties[segment] ??= {
                type: 'object',
                properties: {},
                additionalProperties: false
            };
            parent = parent.properties[segment];
        }
        if (!last) continue;
        parent.properties ??= {};
        const prior = parent.properties[last];
        parent.properties[last] = {...field.schema, ...prior};
        if (
            (field.schema.type === 'object' ||
                (Array.isArray(field.schema.type) &&
                    field.schema.type.includes('object'))) &&
            field.schema.additionalProperties === undefined
        ) {
            parent.properties[last].properties ??= {};
            parent.properties[last].additionalProperties =
                !component.fields.some((other) =>
                    other.path.startsWith(`${field.path}.`)
                );
        }
    }
    return root;
}

const schemas = new Map(
    CONFIGURATION_CATALOG.map((component) => [
        component.key,
        componentSchema(component)
    ])
);

function schemaIssues(input: {
    value: unknown;
    schema: JsonSchema;
    prefix: string;
}): Issues {
    try {
        validateParams(input.value, input.schema);
        return [];
    } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        return error.failures.map((issue) => ({
            ...issue,
            field:
                issue.field && issue.field !== '(root)'
                    ? `${input.prefix}.${issue.field}`
                    : input.prefix
        }));
    }
}

function nestedValue(settings: Record<string, unknown>, path: string): unknown {
    let value: unknown = settings;
    for (const segment of path.split('.')) {
        if (!isRecord(value) || !Object.hasOwn(value, segment))
            return undefined;
        value = value[segment];
    }
    return value;
}

export function validateComponentSettings(input: {
    key: string;
    settings: Record<string, unknown>;
}): Issues {
    const component = configurationComponent(input.key);
    if (!component || component.configurable === false)
        return [
            {
                field: input.key,
                code: 'additional_property',
                error: 'Component has no supported editable settings'
            }
        ];
    const issues = schemaIssues({
        value: input.settings,
        schema: schemas.get(component.key) ?? {},
        prefix: input.key
    });
    for (const field of component.fields) {
        const value = nestedValue(input.settings, field.path);
        if (value === undefined) continue;
        const order = field.schema.orderedRange;
        if (
            (order === 'strict' || order === 'inclusive') &&
            Array.isArray(value) &&
            value.length === 2 &&
            typeof value[0] === 'number' &&
            typeof value[1] === 'number' &&
            (order === 'strict' ? value[0] >= value[1] : value[0] > value[1])
        )
            issues.push({
                field: `${input.key}.${field.path}`,
                code: 'range_invalid',
                error: 'The upper bound must follow the lower bound'
            });
        const lowerPath = field.schema.greaterThanField;
        const lower =
            typeof lowerPath === 'string'
                ? nestedValue(input.settings, lowerPath)
                : undefined;
        if (
            typeof value === 'number' &&
            typeof lower === 'number' &&
            value <= lower
        )
            issues.push({
                field: `${input.key}.${field.path}`,
                code: 'range_invalid',
                error: 'The upper limit must exceed the lower limit'
            });
        const conflicts = field.schema.conflictsWith;
        if (
            Array.isArray(conflicts) &&
            conflicts.some(
                (path) =>
                    typeof path === 'string' &&
                    nestedValue(input.settings, path) !== undefined
            )
        )
            issues.push({
                field: `${input.key}.${field.path}`,
                code: 'range_invalid',
                error: 'This setting cannot be combined with the selected settings'
            });
        const locks = field.schema.locks;
        if (
            Array.isArray(locks) &&
            locks.some(
                (lock) =>
                    isRecord(lock) &&
                    lock.value === value &&
                    Array.isArray(lock.fields) &&
                    lock.fields.some(
                        (path) =>
                            typeof path === 'string' &&
                            nestedValue(input.settings, path) !== undefined
                    )
            )
        )
            issues.push({
                field: `${input.key}.${field.path}`,
                code: 'range_invalid',
                error: 'The selected preset controls these settings'
            });
    }
    return issues;
}

function resolveCommand(
    key: string,
    value: unknown
): {command?: ConfigurationCommand; issues: Issues} {
    const match = /^([A-Za-z][A-Za-z0-9]*)(?::([0-9]+))?$/.exec(key);
    const component = match ? configurationComponent(match[1]) : undefined;
    if (
        !match ||
        !isRecord(value) ||
        !component ||
        component.configurable === false
    )
        return {
            issues: [
                {
                    field: key,
                    code: 'additional_property',
                    error: 'Unsupported configuration component or settings'
                }
            ]
        };
    const keyId = match[2] === undefined ? undefined : Number(match[2]);
    const {id: configuredId, ...settings} = value;
    const id = keyId ?? configuredId;
    if (
        component.indexed &&
        (typeof id !== 'number' ||
            !Number.isSafeInteger(id) ||
            id < 0 ||
            id > 2147483647 ||
            (keyId !== undefined &&
                configuredId !== undefined &&
                keyId !== configuredId))
    )
        return {
            issues: [
                {
                    field: `${key}.id`,
                    code: 'range_invalid',
                    error: 'An explicit valid component id is required'
                }
            ]
        };
    if (!component.indexed && id !== undefined)
        return {
            issues: [
                {
                    field: `${key}.id`,
                    code: 'additional_property',
                    error: 'This component does not accept an id'
                }
            ]
        };
    const issues = validateComponentSettings({key, settings});
    return {
        issues,
        command: {
            method: `${component.namespace}.SetConfig`,
            params: component.indexed
                ? {id: id as number, config: settings}
                : {config: settings}
        }
    };
}

function resolveConfiguration(config: unknown): {
    commands: ConfigurationCommand[];
    issues: Issues;
} {
    if (!isRecord(config))
        return {
            commands: [],
            issues: [
                {
                    field: 'config',
                    code: 'type',
                    error: 'Configuration must be an object'
                }
            ]
        };
    const commands: ConfigurationCommand[] = [];
    const issues: Issues = [];
    const targets = new Set<string>();
    for (const [key, value] of Object.entries(config)) {
        if (key === 'name' || key === '__meta') continue;
        const result = resolveCommand(key, value);
        issues.push(...result.issues);
        if (!result.command) continue;
        const target = `${result.command.method}:${result.command.params.id ?? ''}`;
        if (targets.has(target))
            issues.push({
                field: key,
                code: 'range_invalid',
                error: 'Duplicate configuration target'
            });
        targets.add(target);
        commands.push(result.command);
    }
    if (!commands.length && !issues.length)
        issues.push({
            field: 'config',
            code: 'min_properties',
            error: 'Configuration must contain settings'
        });
    return {commands, issues};
}

export function validateConfiguration(
    config: unknown
): ConfigurationValidationResult {
    const {issues} = resolveConfiguration(config);
    return {valid: issues.length === 0, issues};
}

export function configurationCommands(config: unknown): ConfigurationCommand[] {
    const {commands, issues} = resolveConfiguration(config);
    if (issues.length) throw new ValidationError(issues);
    return commands;
}

// Configurations equal to the stored ones are kept as saved, so an older
// native-only configuration does not block editing another one.
export function validateConfigurationProfile(
    profile: unknown,
    stored: unknown = null
): ConfigurationValidationResult {
    if (!isRecord(profile))
        return {
            valid: false,
            issues: [
                {
                    field: 'profile',
                    code: 'type',
                    error: 'Profile must be an object'
                }
            ]
        };
    const issues = Object.entries(profile)
        .filter(
            ([key, value]) =>
                key !== '__meta' &&
                !(
                    isRecord(stored) &&
                    Object.hasOwn(stored, key) &&
                    isDeepStrictEqual(stored[key], value)
                )
        )
        .flatMap(([key, value]) =>
            validateConfiguration(value).issues.map((issue) => ({
                ...issue,
                field: `${key}.${issue.field}`
            }))
        );
    return {valid: issues.length === 0, issues};
}
