import {createHash} from 'node:crypto';

import type {EditorDeployFlow} from '../types/automationEditorDeployAudit.types';

// Larger deploys still get a row, with the flows marked unknown.
export const MAX_CAPTURE_BYTES = 4 * 1024 * 1024;

const GLOBAL_SCOPE = 'global';

export function sha256(data: Buffer | string): string {
    return createHash('sha256').update(data).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Node-RED sends either a node array or {rev, flows: [...]}.
export function nodesAndRev(parsed: unknown): {nodes: unknown[]; rev?: string} {
    if (Array.isArray(parsed)) return {nodes: parsed};
    if (isRecord(parsed) && Array.isArray(parsed.flows)) {
        const rev = parsed.rev;
        return {
            nodes: parsed.flows,
            rev: typeof rev === 'string' ? rev.slice(0, 64) : undefined
        };
    }
    return {nodes: []};
}

function scopeOf(node: unknown): {scope: string; node: unknown} {
    if (!isRecord(node)) return {scope: GLOBAL_SCOPE, node};
    const tab = node.type === 'tab' ? node.id : node.z;
    return {
        scope: typeof tab === 'string' && tab ? tab.slice(0, 64) : GLOBAL_SCOPE,
        node
    };
}

/** One hash per tab (tab node plus its nodes); nodes without a tab share one. */
export function flowHashes(nodes: unknown[]): EditorDeployFlow[] {
    const byScope = new Map<string, unknown[]>();
    for (const item of nodes) {
        const {scope, node} = scopeOf(item);
        const list = byScope.get(scope);
        if (list) list.push(node);
        else byScope.set(scope, [node]);
    }
    return [...byScope].map(([id, list]) => ({
        id,
        hash: sha256(JSON.stringify(list))
    }));
}
