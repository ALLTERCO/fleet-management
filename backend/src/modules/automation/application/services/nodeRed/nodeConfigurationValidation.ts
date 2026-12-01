import {
    expectedOutputs,
    hasDangerousKey,
    installedDefinition,
    isRecord,
    matchesKind,
    validateJsonObjectProperty,
    validateOutputWires,
    validateReferences
} from '../../utils/automationNodeConfigurationChecks.util';
import {NODE_RULES} from '../../utils/automationNodeConfigurationRules.util';
import {
    CONFIG_RULES,
    FLEET_OPERATION_TYPES,
    issue,
    withoutDuplicates
} from '../../utils/automationNodeConfigurationValidation.util';
import {checkAgainstDefinition} from '../../utils/nodeRed/nodeDefinitions.utils';

import type {
    FieldRule,
    NodeConfigurationIssue,
    NodeConfigurationValidationInput,
    NodeRule,
    ScopeContext,
    SubflowInput
} from '../../types/automationNodeConfigurationValidation.types';
import type {FlowRecord} from '../../types/automationNodeDefinitions.types';

function validateFields(
    record: FlowRecord,
    path: string,
    rules: Readonly<Record<string, FieldRule>>
): NodeConfigurationIssue[] {
    const issues: NodeConfigurationIssue[] = [];
    for (const [property, rule] of Object.entries(rules)) {
        const rawValue = record[property];
        const value =
            rule.numericString &&
            typeof rawValue === 'string' &&
            rawValue.trim() !== ''
                ? Number(rawValue)
                : rawValue;
        const propertyPath = `${path}.${property}`;
        if (value === undefined || value === null || value === '') {
            if (rule.required) {
                issues.push(
                    issue('property_required', propertyPath, 'is required')
                );
            }
            continue;
        }
        if (!matchesKind(value, rule.kind)) {
            issues.push(
                issue('property_type', propertyPath, `must be ${rule.kind}`)
            );
            continue;
        }
        if (rule.values && !rule.values.includes(value)) {
            issues.push(
                issue(
                    'property_value',
                    propertyPath,
                    'has an unsupported value'
                )
            );
        }
        if (
            typeof value === 'number' &&
            ((rule.minimum !== undefined && value < rule.minimum) ||
                (rule.maximum !== undefined && value > rule.maximum))
        ) {
            issues.push(
                issue(
                    'property_range',
                    propertyPath,
                    'is outside the supported range'
                )
            );
        }
    }
    return issues;
}

function handRuleIssues(
    record: FlowRecord,
    path: string,
    rules: NodeRule,
    context: ScopeContext
): NodeConfigurationIssue[] {
    const issues: NodeConfigurationIssue[] = [];
    if (rules.fields)
        issues.push(...validateFields(record, path, rules.fields));
    if (rules.references) {
        issues.push(
            ...validateReferences(
                record,
                path,
                rules.references,
                context.configsById
            )
        );
    }
    if (
        FLEET_OPERATION_TYPES.includes(
            record.type as (typeof FLEET_OPERATION_TYPES)[number]
        )
    ) {
        issues.push(...validateJsonObjectProperty(record, path, 'paramsJson'));
    }
    if (record.type === 'fm-device-event') {
        issues.push(...validateJsonObjectProperty(record, path, 'filterJson'));
    }
    return issues;
}

function validateRecord(
    record: FlowRecord,
    path: string,
    rules: NodeRule | undefined,
    context: ScopeContext
): NodeConfigurationIssue[] {
    const issues: NodeConfigurationIssue[] = [];
    if (hasDangerousKey(record)) {
        issues.push(
            issue(
                'dangerous_property',
                path,
                'contains a prototype-mutating property name'
            )
        );
    }
    if (rules) issues.push(...handRuleIssues(record, path, rules, context));
    const definition = installedDefinition(record, context.definitions);
    if (definition) {
        issues.push(
            ...checkAgainstDefinition({
                record,
                path,
                definition,
                configsById: context.configsById,
                registeredTypes: context.registeredTypes
            })
        );
    }
    issues.push(
        ...validateOutputWires(
            record,
            path,
            expectedOutputs(record, rules, context),
            context.nodeIds
        )
    );
    return withoutDuplicates(issues);
}

function validateSubflowInterface(
    subflow: SubflowInput,
    path: string
): NodeConfigurationIssue[] {
    const issues: NodeConfigurationIssue[] = [];
    const nodesById = new Map(
        subflow.nodes.map((node) => [String(node.id), node])
    );
    for (const property of ['in', 'out'] as const) {
        const ports = subflow.properties[property];
        if (ports === undefined) continue;
        if (!Array.isArray(ports)) {
            issues.push(
                issue(
                    'subflow_interface_type',
                    `${path}.properties.${property}`,
                    'must be an array'
                )
            );
            continue;
        }
        ports.forEach((port, portIndex) => {
            const portPath = `${path}.properties.${property}[${portIndex}]`;
            if (!isRecord(port) || !Array.isArray(port.wires)) {
                issues.push(
                    issue(
                        'subflow_interface_type',
                        portPath,
                        'must contain a wires array'
                    )
                );
                return;
            }
            port.wires.forEach((wire, wireIndex) => {
                const wirePath = `${portPath}.wires[${wireIndex}]`;
                if (!isRecord(wire) || typeof wire.id !== 'string') {
                    issues.push(
                        issue(
                            'subflow_interface_type',
                            wirePath,
                            'must name a child node id'
                        )
                    );
                    return;
                }
                const target = nodesById.get(wire.id);
                const fromInput = property === 'out' && wire.id === subflow.id;
                if (!target && !fromInput) {
                    issues.push(
                        issue(
                            'subflow_wire_target_missing',
                            `${wirePath}.id`,
                            `references missing node ${wire.id}`
                        )
                    );
                }
                const port = Number(wire.port);
                const targetRule = Object.hasOwn(
                    NODE_RULES,
                    String(target?.type)
                )
                    ? NODE_RULES[String(target?.type)]
                    : undefined;
                const outputCount = fromInput
                    ? Array.isArray(subflow.properties.in)
                        ? subflow.properties.in.length
                        : 0
                    : typeof targetRule?.outputs === 'function'
                      ? targetRule.outputs(target ?? {})
                      : targetRule?.outputs;
                if (
                    property === 'out' &&
                    (!Number.isSafeInteger(wire.port) ||
                        port < 0 ||
                        (outputCount !== undefined && port >= outputCount))
                ) {
                    issues.push(
                        issue(
                            'subflow_wire_port_range',
                            `${wirePath}.port`,
                            'must be a non-negative integer within the child output range'
                        )
                    );
                }
            });
        });
    }
    return issues;
}

export function validateNodeConfigurations(
    input: NodeConfigurationValidationInput
): NodeConfigurationIssue[] {
    const issues: NodeConfigurationIssue[] = [];
    const globalConfigs = [
        ...(input.externalConfigs ?? []),
        ...input.graph.configs
    ];
    const subflowOutputs = new Map(
        input.graph.subflows.map((subflow) => [
            subflow.id,
            Array.isArray(subflow.properties.out)
                ? subflow.properties.out.length
                : 0
        ])
    );
    const definitions = input.definitions ?? null;
    const registeredTypes = new Set(Object.keys(definitions?.types ?? {}));
    const validateScope = (
        nodes: FlowRecord[],
        configs: FlowRecord[],
        path: string
    ): void => {
        const allConfigs = [...globalConfigs, ...configs];
        const context: ScopeContext = {
            configsById: new Map(
                allConfigs.map((record) => [String(record.id), record])
            ),
            nodeIds: new Set(nodes.map((record) => String(record.id))),
            subflowOutputs,
            definitions,
            registeredTypes
        };
        configs.forEach((record, index) => {
            issues.push(
                ...validateRecord(
                    record,
                    `${path}.configs[${index}]`,
                    Object.hasOwn(CONFIG_RULES, String(record.type))
                        ? CONFIG_RULES[String(record.type)]
                        : undefined,
                    context
                )
            );
        });
        nodes.forEach((record, index) => {
            issues.push(
                ...validateRecord(
                    record,
                    `${path}.nodes[${index}]`,
                    Object.hasOwn(NODE_RULES, String(record.type))
                        ? NODE_RULES[String(record.type)]
                        : undefined,
                    context
                )
            );
        });
    };

    validateScope(input.graph.nodes, input.graph.configs, 'graph');
    input.graph.subflows.forEach((subflow, index) => {
        const path = `graph.subflows[${index}]`;
        issues.push(...validateSubflowInterface(subflow, path));
        validateScope(subflow.nodes, subflow.configs, path);
    });
    return issues;
}
