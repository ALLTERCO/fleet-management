import type {McpReason} from './aiAssistantMcpErrors.types';

/** One failed field, as a JSON Pointer (RFC 6901) into what was validated. */
export interface InvalidParam {
    pointer: string;
    code: string;
}

/** Pointers are relative to the method's params when method is set, else to tool arguments */
export interface ToolErrorDetail {
    reason: McpReason | 'rpc_error' | 'tool_failed';
    retryable: boolean;
    rpcCode?: number;
    method?: string;
    tool?: string;
    invalidParams?: InvalidParam[];
}
