import {McpError} from '../types/aiAssistantMcp.error';
import {DEVICE_SELECTOR_EQUIVALENTS} from './aiAssistantWriteSummary.util';

import type {JsonSchema} from '../types/aiAssistantWriteSummaryAi.types';

// Reject before a token is issued when a required Describe param is absent.
export function assertParamsValid(
    method: string,
    params: Record<string, unknown>,
    schema: unknown
): void {
    const s = schema as JsonSchema | undefined;
    for (const key of s?.required ?? []) {
        const plural = DEVICE_SELECTOR_EQUIVALENTS[key];
        if (plural && Array.isArray(params[plural])) continue;
        if (params[key] === undefined) {
            throw new McpError(
                'invalid_params',
                `${method} requires "${key}"`,
                {tool: 'fm_write', method}
            );
        }
    }
}
