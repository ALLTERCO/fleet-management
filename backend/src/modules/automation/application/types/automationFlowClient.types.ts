import type {
    FlowRecord,
    NodeRedNodeDefinitions
} from './automationNodeDefinitions.types';

/** A raw Node-RED record: a tab, or a node inside one. */

export interface FlowsPayload {
    rev: string;
    flows: FlowRecord[];
}

/** One flow, in the shape the single-flow endpoints use. */
export interface FlowObject {
    id?: string;
    label: string;
    disabled?: boolean;
    nodes: FlowRecord[];
    configs?: FlowRecord[];
}

/** Enabled node types plus the editor definitions they were installed with. */
export interface InstalledNodeRed {
    types: Set<string>;
    // Null when the installed Fleet package cannot describe the definitions.
    definitions: NodeRedNodeDefinitions | null;
}
