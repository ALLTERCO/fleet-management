import type {
    McpEventStreamsPort,
    McpStreamPrincipal
} from '@platform/redis/ports';
import type {EventReader} from './aiAssistantMcpEventFollow.types';

export interface EventFollow {
    sessionId: string;
    principal: McpStreamPrincipal;
    readerOwner: string;
    streams: McpEventStreamsPort;
    /** The reader for the credential as it is now; undefined once refused. */
    currentReader(): Promise<EventReader | undefined>;
    policyEnabled(): Promise<boolean>;
    /** False once the client is gone or the server is stopping the stream. */
    open(): boolean;
    leaseCurrent(): boolean;
    /** Sends one change; false when it could not be sent. */
    deliver(change: {uri: string; gap: boolean}): Promise<boolean>;
    reportFailure(error: unknown): void;
    pollIntervalMs: number;
}
