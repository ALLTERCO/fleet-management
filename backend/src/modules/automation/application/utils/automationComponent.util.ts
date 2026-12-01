import * as crypto from 'node:crypto';

import {DomainError} from '@platform/shared/errors/domainError';

import type {FlowObject} from '../types/automationFlowClient.types';

// Node-RED's own id format: 16 hex characters.
export function newNodeId(): string {
    return crypto.randomBytes(8).toString('hex');
}

export function knownSubflowIds(
    records: readonly Record<string, unknown>[],
    flowId?: string
): Set<string> {
    if (flowId === 'global') return new Set();
    return new Set(
        records
            .filter((record) => record.type === 'subflow')
            .map((record) => String(record.id))
    );
}

export function graphFromFlowObject(flow: FlowObject) {
    return {
        properties: {
            label: flow.label,
            ...(flow.disabled === undefined ? {} : {disabled: flow.disabled})
        },
        nodes: flow.nodes,
        configs: flow.configs ?? [],
        subflows: []
    };
}

export function invalidGraphOffset(message: string): never {
    throw DomainError.invalidParams(message, [
        {field: 'offset', error: message, code: 'graph_page_offset'}
    ]);
}

export function assertCurrentRevision(actual: string, expected: string): void {
    if (actual === expected) return;
    throw new DomainError('ResourceConflict', {
        message: 'Node-RED graph changed after it was read',
        details: {expectedRevision: expected, actualRevision: actual}
    });
}
