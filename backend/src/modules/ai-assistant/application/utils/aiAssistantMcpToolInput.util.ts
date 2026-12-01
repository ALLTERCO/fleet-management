// Validates tool args against the advertised schema; failures are tool errors the model reads
import {
    type JsonSchema,
    ValidationError,
    validateParams
} from '@platform/rpc/utils/validation';

import {McpError} from '../types/aiAssistantMcp.error';

export function assertToolInput(
    tool: {name: string; inputSchema: JsonSchema},
    args: Record<string, unknown>
): void {
    try {
        // A copy, because validation fills in schema defaults.
        validateParams(structuredClone(args), tool.inputSchema);
    } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        throw new McpError(
            'invalid_params',
            `${tool.name} arguments: ${error.message}`,
            {tool: tool.name, details: {fieldErrors: error.failures}}
        );
    }
}
