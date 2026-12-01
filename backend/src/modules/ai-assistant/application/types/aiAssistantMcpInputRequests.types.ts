import type {ElicitationOwner} from './aiAssistantMcpSessions.types';

/** The tools/call this approval belongs to, and who makes it. */
export interface ApprovalCall {
    owner: ElicitationOwner;
    tool: string;
    args: Record<string, unknown>;
    protocolVersion: string;
}
