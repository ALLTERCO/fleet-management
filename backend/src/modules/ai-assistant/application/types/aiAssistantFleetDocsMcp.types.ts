import type {OperateCaller} from './ai/types.js';
import type {OperateElicit} from './aiAssistantAgentOperate.types';
import type {RpcExecutor} from './aiAssistantLiveTools.types';
import type {McpEventResourcePort} from './aiAssistantMcpEventResources.types';
import type {McpLevel} from './aiAssistantMcpGovernance.types';
import type {RequestProtocol} from './aiAssistantMcpProtocolEra.types';
import type {McpRoleSelection} from './aiAssistantMcpRoles.types';
import type {OperationStore} from './aiAssistantOperationStore.types';

export interface McpMessage {
    jsonrpc?: string;
    id?: number | string | null;
    method?: string;
    // Set when the client ANSWERS a server request (elicitation); no method means a response
    result?: unknown;
    error?: unknown;
    params?: {
        uri?: string;
        name?: string;
        arguments?: Record<string, unknown>;
        capabilities?: Record<string, unknown>;
        protocolVersion?: string;
        /** notifications/cancelled: the request being withdrawn, and why. */
        requestId?: string | number;
        reason?: string;
        /** logging/setLevel: the lowest level the client wants. */
        level?: string;
        /** MCP request metadata. progressToken asks for progress updates. */
        _meta?: {progressToken?: string | number} & Record<string, unknown>;
        /** subscriptions/listen: the notification types the client wants. */
        notifications?: unknown;
        /** A multi round-trip retry: the answers and the state echoed back. */
        inputResponses?: unknown;
        requestState?: unknown;
        /** tasks/get, tasks/update, tasks/cancel: which task. */
        taskId?: unknown;
    };
}

export type McpMessageKind = 'request' | 'notification' | 'response';

export interface McpContext {
    execute?: RpcExecutor;
    caller?: McpCaller;
    audit?: McpAudit;
    // Effective level (env ceiling ∩ tenant) from the route; absent defaults to read, the safe floor
    level?: McpLevel;
    // Which slice the key works in; orthogonal to level; absent means unrestricted
    role?: McpRoleSelection;
    // Present only if the client can prompt a human; otherwise the confirm-token flow signs off
    elicit?: OperateElicit;
    operations?: OperationStore;
    resources?: McpEventResourcePort;
    // Revisions this transport speaks; absent means every supported one.
    protocolVersions?: readonly string[];
    // Revision this request speaks; absent means a session revision, as on stdio
    protocol?: RequestProtocol;
    // A stateless client can open subscriptions/listen when an event stream store is configured
    eventSubscriptions?: boolean;
    // Aborted when the client cancels the request.
    signal?: AbortSignal;
}

// Live tools need an executor and caller identity; stdio and unauthenticated paths stay docs-only
type McpCaller = OperateCaller;

export type McpAudit = (entry: {
    tool: string;
    method?: string;
    success: boolean;
    errorMessage?: string;
}) => Promise<number | null>;
