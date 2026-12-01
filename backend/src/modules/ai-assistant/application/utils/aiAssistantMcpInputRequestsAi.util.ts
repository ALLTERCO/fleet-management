import {McpError} from '../types/aiAssistantMcp.error';

export function invalidState(message: string): McpError {
    return new McpError('invalid_request_state', message, {retryable: false});
}
