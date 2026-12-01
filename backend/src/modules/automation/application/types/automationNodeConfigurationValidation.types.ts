import type {
    FlowRecord,
    NodeRedNodeDefinitions
} from './automationNodeDefinitions.types';

export interface NodeConfigurationIssue {
    code: string;
    path: string;
    message: string;
}

export interface SubflowInput {
    properties: FlowRecord;
    nodes: FlowRecord[];
    configs: FlowRecord[];
    id: string;
}

interface GraphInput {
    nodes: FlowRecord[];
    configs: FlowRecord[];
    subflows: SubflowInput[];
}

export interface NodeConfigurationValidationInput {
    graph: GraphInput;
    externalConfigs?: readonly FlowRecord[];
    // Installed editor definitions; null when Node-RED could not describe them.
    definitions?: NodeRedNodeDefinitions | null;
}

export interface NodeConfigurationValidationCoverage {
    version: 1;
    definitionSource: 'installed-node-red' | 'unavailable';
    validatedNodeTypes: string[];
    partiallyValidatedNodeTypes: string[];
    unvalidatedInstalledNodeTypes: string[];
    uncheckedProperties: Array<{type: string; properties: string[]}>;
    evaluatesEditorJavaScript: false;
}

// Everything one record is checked against inside its flow or subflow.
export interface ScopeContext {
    configsById: ReadonlyMap<string, FlowRecord>;
    nodeIds: ReadonlySet<string>;
    subflowOutputs: ReadonlyMap<string, number>;
    definitions: NodeRedNodeDefinitions | null;
    registeredTypes: ReadonlySet<string>;
}

export type ValueKind = 'boolean' | 'integer' | 'number' | 'object' | 'string';

export interface FieldRule {
    kind: ValueKind;
    required?: boolean;
    numericString?: boolean;
    values?: readonly unknown[];
    minimum?: number;
    maximum?: number;
}

export interface ReferenceRule {
    property: string;
    types: readonly string[];
    required?: boolean;
}

export interface NodeRule {
    fields?: Readonly<Record<string, FieldRule>>;
    outputs?: number | ((record: FlowRecord) => number | undefined);
    references?: readonly ReferenceRule[];
}
