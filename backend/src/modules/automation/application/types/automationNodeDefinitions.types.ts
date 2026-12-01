export type FlowRecord = Record<string, unknown>;

export interface NodeRedNodeDefinition {
    category: string | null;
    outputs: number | null;
    defaults: Record<string, NodeRedPropertyDefinition>;
    credentials: string[];
}

export interface NodeRedNodeDefinitions {
    version: 1;
    types: Record<string, NodeRedNodeDefinition>;
    failures: Array<{script: number; reason: string}>;
}

export interface NodeRedPropertyDefinition {
    value?: unknown;
    required?: boolean;
    configType?: string;
    validator?: NodeRedPropertyValidator;
}

export type NodeRedPropertyValidator =
    | {kind: 'number'; blankAllowed: boolean}
    | {kind: 'regex'; source: string; flags: string}
    | {
          kind: 'typedInput';
          type?: string;
          typeField?: string;
          allowBlank: boolean;
          allowUndefined: boolean;
      }
    | {kind: 'custom'};
