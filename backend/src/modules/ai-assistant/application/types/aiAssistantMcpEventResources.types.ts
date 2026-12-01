export interface McpEventResourcePort {
    read(uri: string): Promise<{uri: string; mimeType: string; text: string}>;
    // Only with a durable event stream; stateless clients use subscriptions/listen
    subscribe?(uri: string): Promise<void>;
    unsubscribe?(uri: string): Promise<void>;
}

export interface McpEventPollResult {
    cursor: string;
    changed: boolean;
    gap?: boolean;
}
