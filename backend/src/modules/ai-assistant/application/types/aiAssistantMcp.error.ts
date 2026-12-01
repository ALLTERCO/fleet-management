import type {McpReason} from './aiAssistantMcpErrors.types';

export class McpError extends Error {
    readonly reason: McpReason;
    readonly method?: string;
    readonly tool?: string;
    readonly retryable: boolean;
    // Fields a protocol error must carry in data, e.g. supported versions
    readonly details?: Record<string, unknown>;

    constructor(
        reason: McpReason,
        message: string,
        opts: {
            method?: string;
            tool?: string;
            retryable?: boolean;
            details?: Record<string, unknown>;
        } = {}
    ) {
        super(message);
        this.name = 'McpError';
        this.reason = reason;
        this.method = opts.method;
        this.tool = opts.tool;
        this.retryable = opts.retryable ?? false;
        this.details = opts.details;
    }
}
