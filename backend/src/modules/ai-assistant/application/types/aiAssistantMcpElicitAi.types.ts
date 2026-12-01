export interface ElicitationParams {
    message: string;
    requestedSchema: Record<string, unknown>;
}

export interface ElicitationRequest {
    jsonrpc: '2.0';
    id: string;
    method: 'elicitation/create';
    params: ElicitationParams;
}

export type LongestRemember = 'ttl' | 'forever';

export interface ElicitationOptions {
    allowRemember?: boolean;
    /** The longest "stop asking" the form offers (default: the longest). */
    longestRemember?: LongestRemember;
    protocolVersion?: string;
}
