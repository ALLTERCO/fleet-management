import type {McpEventPollResult} from './aiAssistantMcpEventResources.types';

/** The governed reads a follow needs, as the credential allows them now. */
export interface EventReader {
    validate(uri: string): Promise<void>;
    poll(uri: string, cursor?: string): Promise<McpEventPollResult>;
}

/** Why a follow ended: closed, not admitted any more, stream taken by another reader, or read failed */
export type EventFollowEnd =
    | 'closed'
    | 'credential'
    | 'policy'
    | 'lease'
    | 'failed';
