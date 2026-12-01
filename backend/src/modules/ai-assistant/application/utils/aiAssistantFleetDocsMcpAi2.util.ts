import {McpError} from '../types/aiAssistantMcp.error';
import {HIDDEN_CHARACTERS} from './ai/promptText';

import type {McpMessage} from '../types/aiAssistantFleetDocsMcp.types';
import type {McpPrompt} from '../types/aiAssistantFleetDocsMcpAi.types';

export function invalidRequest(message: string): McpError {
    return new McpError('invalid_request', message, {retryable: false});
}

// Prompt values reach the model: bound them and refuse invisible control characters
const MAX_PROMPT_ARGUMENT_CHARS = 500;

function invalidPromptArgument(prompt: string, message: string): McpError {
    return new McpError('invalid_params', `Prompt ${prompt}: ${message}`);
}

export function readPromptArguments(
    prompt: McpPrompt,
    raw: unknown
): Record<string, string> {
    if (raw === undefined) raw = {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw invalidPromptArgument(prompt.name, 'arguments must be an object');
    }
    const declared = new Set((prompt.arguments ?? []).map((arg) => arg.name));
    const values: Record<string, string> = {};
    for (const [name, value] of Object.entries(raw)) {
        if (!declared.has(name)) {
            throw invalidPromptArgument(
                prompt.name,
                `unknown argument "${name}"`
            );
        }
        if (typeof value !== 'string') {
            throw invalidPromptArgument(
                prompt.name,
                `"${name}" must be a string`
            );
        }
        if (value.length > MAX_PROMPT_ARGUMENT_CHARS) {
            throw invalidPromptArgument(
                prompt.name,
                `"${name}" is longer than ${MAX_PROMPT_ARGUMENT_CHARS} characters`
            );
        }
        if (HIDDEN_CHARACTERS.test(value)) {
            throw invalidPromptArgument(
                prompt.name,
                `"${name}" contains invisible control or format characters`
            );
        }
        values[name] = value;
    }
    for (const arg of prompt.arguments ?? []) {
        if (arg.required && !values[arg.name]?.trim()) {
            throw invalidPromptArgument(prompt.name, `requires "${arg.name}"`);
        }
    }
    return values;
}

// A malformed tools/call breaks the request schema: a protocol error.
export function readToolCall(params: McpMessage['params']) {
    const name = params?.name;
    if (typeof name !== 'string' || !name) {
        throw new McpError('invalid_params', 'tools/call needs a tool name');
    }
    const args = params?.arguments ?? {};
    if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        throw new McpError(
            'invalid_params',
            'tools/call arguments must be an object',
            {
                tool: name
            }
        );
    }
    return {name, args};
}
