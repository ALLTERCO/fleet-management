export type ProtocolEra = 'session' | 'stateless';

export type RequestProtocol =
    | {version: string; era: 'session'}
    | {version: string; era: 'stateless'; meta: StatelessMeta};

/** What a stateless request says about its client, read from `_meta`. */
export interface StatelessMeta {
    clientCapabilities: Record<string, unknown>;
    clientInfo?: unknown;
    logLevel?: string;
}
