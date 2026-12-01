import {issue} from './automationNodeConfigurationValidation.util';
import {definitionOutputs} from './nodeRed/nodeDefinitions.utils';

import type {
    NodeConfigurationIssue,
    NodeRule,
    ReferenceRule,
    ScopeContext,
    ValueKind
} from '../types/automationNodeConfigurationValidation.types';
import type {
    FlowRecord,
    NodeRedNodeDefinition,
    NodeRedNodeDefinitions
} from '../types/automationNodeDefinitions.types';

export function isRecord(value: unknown): value is FlowRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasDangerousKey(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(hasDangerousKey);
    if (!isRecord(value)) return false;
    return Object.entries(value).some(
        ([key, child]) =>
            key === '__proto__' ||
            key === 'prototype' ||
            key === 'constructor' ||
            hasDangerousKey(child)
    );
}

export function matchesKind(value: unknown, kind: ValueKind): boolean {
    if (kind === 'object') return isRecord(value);
    if (kind === 'integer') return Number.isSafeInteger(value);
    if (kind === 'number') {
        return typeof value === 'number' && Number.isFinite(value);
    }
    return typeof value === kind;
}

export function validateReferences(
    record: FlowRecord,
    path: string,
    rules: readonly ReferenceRule[],
    configsById: ReadonlyMap<string, FlowRecord>
): NodeConfigurationIssue[] {
    const issues: NodeConfigurationIssue[] = [];
    for (const rule of rules) {
        const value = record[rule.property];
        const propertyPath = `${path}.${rule.property}`;
        if (typeof value !== 'string' || !value.trim()) {
            if (rule.required) {
                issues.push(
                    issue(
                        'config_reference_missing',
                        propertyPath,
                        'is required'
                    )
                );
            }
            continue;
        }
        const target = configsById.get(value);
        if (!target) {
            issues.push(
                issue(
                    'config_reference_missing',
                    propertyPath,
                    `references missing config ${value}`
                )
            );
        } else if (!rule.types.includes(String(target.type))) {
            issues.push(
                issue(
                    'config_reference_type',
                    propertyPath,
                    'references the wrong config type'
                )
            );
        }
    }
    return issues;
}

export function validateOutputWires(
    record: FlowRecord,
    path: string,
    expectedOutputs: number | undefined,
    nodeIds: ReadonlySet<string>
): NodeConfigurationIssue[] {
    if (!Array.isArray(record.wires)) return [];
    const issues: NodeConfigurationIssue[] = [];
    if (
        expectedOutputs !== undefined &&
        record.wires.length > expectedOutputs
    ) {
        issues.push(
            issue(
                'wire_output_count',
                `${path}.wires`,
                `cannot exceed ${expectedOutputs} output arrays`
            )
        );
    }
    record.wires.forEach((output, outputIndex) => {
        if (!Array.isArray(output)) return;
        output.forEach((target, targetIndex) => {
            if (typeof target === 'string' && !nodeIds.has(target)) {
                issues.push(
                    issue(
                        'wire_target_missing',
                        `${path}.wires[${outputIndex}][${targetIndex}]`,
                        `references missing node ${target}`
                    )
                );
            }
        });
    });
    return issues;
}

export function validateJsonObjectProperty(
    record: FlowRecord,
    path: string,
    property: string
): NodeConfigurationIssue[] {
    const value = record[property];
    if (value === undefined || value === '') return [];
    if (typeof value !== 'string') return [];
    try {
        const parsed: unknown = JSON.parse(value);
        if (isRecord(parsed) && !hasDangerousKey(parsed)) return [];
    } catch {
        // The stable issue below covers malformed JSON and non-object JSON.
    }
    return [
        issue(
            'property_json_object',
            `${path}.${property}`,
            'must be JSON for an object without prototype-mutating keys'
        )
    ];
}

export function installedDefinition(
    record: FlowRecord,
    definitions: NodeRedNodeDefinitions | null
): NodeRedNodeDefinition | undefined {
    const type = String(record.type ?? '');
    return definitions && Object.hasOwn(definitions.types, type)
        ? definitions.types[type]
        : undefined;
}

export function expectedOutputs(
    record: FlowRecord,
    rules: NodeRule | undefined,
    context: ScopeContext
): number | undefined {
    if (rules) {
        return typeof rules.outputs === 'function'
            ? rules.outputs(record)
            : rules.outputs;
    }
    const type = String(record.type ?? '');
    if (type.startsWith('subflow:')) {
        return context.subflowOutputs.get(type.slice('subflow:'.length));
    }
    const definition = installedDefinition(record, context.definitions);
    return definition ? definitionOutputs(record, definition) : undefined;
}
