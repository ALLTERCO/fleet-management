import type {FlowRecord} from '../types/automationNodeDefinitions.types';

export function jsonBody(value: unknown): {
    body: string;
    headers: Record<string, string>;
} {
    return {
        body: JSON.stringify(value),
        headers: {'content-type': 'application/json'}
    };
}

export function isRecord(value: unknown): value is FlowRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
