import {createHash} from 'node:crypto';

import {protocolEraOf, TOOL_ERROR_META} from './aiAssistantFleetDocsMcp.util';
import {mcpRoleFromAudience} from './aiAssistantMcpRoles.util';

import type {user_t} from '@platform/rpc/types';
import type {McpMessage} from '../types/aiAssistantFleetDocsMcp.types';
import type {ApprovalCall} from '../types/aiAssistantMcpInputRequests.types';
import type {
    ProtocolEra,
    RequestProtocol
} from '../types/aiAssistantMcpProtocolEra.types';
import type {McpRoleSelection} from '../types/aiAssistantMcpRoles.types';
import type {ElicitationOwner} from '../types/aiAssistantMcpSessions.types';

function normalizedOrigin(value: string): string | null {
    try {
        return new URL(value).origin;
    } catch {
        return null;
    }
}

/** DNS-rebinding guard: a sent Origin must match the public URL; a rebound name has a good Host */
export function mcpOriginAllowed(
    origin: string | undefined,
    publicBaseUrl: string
): boolean {
    if (!origin) return true;
    const expected = normalizedOrigin(publicBaseUrl);
    return expected !== null && normalizedOrigin(origin) === expected;
}

export function namesStatelessRevision(version: string | undefined): boolean {
    return version !== undefined && protocolEraOf(version) === 'stateless';
}

/** Role comes from the same place as the level; both are credential properties fixed per session */
export function effectiveMcpRole(user: user_t | undefined): McpRoleSelection {
    return mcpRoleFromAudience(user?.credentialAudience);
}

// One identity per person and MCP app across token refreshes keeps streams and receipts alive
export function mcpCredentialIdentity(
    user:
        | Pick<user_t, 'credentialId' | 'credentialClientId' | 'userId'>
        | undefined,
    authenticatedToken: string | undefined
): string | undefined {
    if (!user) return undefined;
    if (user.credentialId) return user.credentialId;
    if (!user.userId) return undefined;
    if (user.credentialClientId) {
        return `oauth-client:${user.credentialClientId}:${user.userId}`;
    }
    if (!authenticatedToken) return undefined;
    return `session-sha256:${createHash('sha256').update(authenticatedToken).digest('hex')}`;
}

export function tokenExpiresAtMs(
    token: string | undefined
): number | undefined {
    if (!token) return undefined;
    try {
        const payload = JSON.parse(
            Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')
        ) as {exp?: unknown};
        return typeof payload.exp === 'number' ? payload.exp * 1000 : undefined;
    } catch {
        return undefined;
    }
}

// The principal a tool call runs as, which also owns its prompts.
export function callerFor(
    user: user_t,
    token: string | undefined
): ElicitationOwner {
    return {
        username: user.username,
        userId: user.userId,
        credentialId: mcpCredentialIdentity(user, token),
        organizationId: user.organizationId ?? null
    };
}

// Only a declared elicitation capability at initialize lets the server prompt a human here
export function clientDeclaredElicitation(message: McpMessage): boolean {
    const capabilities = (
        message.params as {capabilities?: Record<string, unknown>} | undefined
    )?.capabilities;
    return (
        typeof capabilities === 'object' &&
        capabilities !== null &&
        'elicitation' in capabilities
    );
}

// The tools/call an approval is bound to: who calls, which tool, which args.
export function approvalCallOf(
    user: user_t,
    token: string | undefined,
    message: McpMessage,
    protocol: Extract<RequestProtocol, {era: 'stateless'}>
): ApprovalCall {
    return {
        owner: callerFor(user, token),
        tool: String(message.params?.name ?? ''),
        args: message.params?.arguments ?? {},
        protocolVersion: protocol.version
    };
}

// A stateless unknown method is 404 to tell it from a missing endpoint; session eras use 200
export function replyStatus(reply: unknown, era: ProtocolEra): number {
    const code = (reply as {error?: {code?: unknown}} | null)?.error?.code;
    return era === 'stateless' && code === -32601 ? 404 : 200;
}

// The stable reason of a failed reply, for the span's error.type.
export function replyErrorType(reply: unknown): string | undefined {
    const answer = reply as {
        error?: {data?: {reason?: unknown}};
        result?: {_meta?: Record<string, {reason?: unknown} | undefined>};
    } | null;
    const reason =
        answer?.error?.data?.reason ??
        answer?.result?._meta?.[TOOL_ERROR_META]?.reason;
    return typeof reason === 'string' ? reason : undefined;
}

export function callFailed(reply: unknown): boolean {
    const answer = reply as {
        error?: unknown;
        result?: {isError?: unknown};
    } | null;
    return Boolean(answer?.error || answer?.result?.isError);
}

export function transportEventId(sessionId: string, redisId: string): string {
    return `${sessionId}:${redisId}`;
}

export function redisEventId(
    sessionId: string,
    transportId: string | undefined
): string | undefined {
    if (!transportId) return undefined;
    const separator = transportId.lastIndexOf(':');
    if (
        separator < 1 ||
        transportId.slice(0, separator) !== sessionId ||
        !/^\d+-\d+$/.test(transportId.slice(separator + 1))
    ) {
        throw new Error('Last-Event-ID belongs to another MCP stream');
    }
    return transportId.slice(separator + 1);
}

export function resourceUriFromPayload(payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object') return undefined;
    const message = payload as {
        method?: unknown;
        params?: {uri?: unknown; data?: {uri?: unknown}};
    };
    if (typeof message.params?.uri === 'string') return message.params.uri;
    return typeof message.params?.data?.uri === 'string'
        ? message.params.data.uri
        : undefined;
}

export function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function resourceUpdated(uri: string, meta?: Record<string, unknown>) {
    return {
        jsonrpc: '2.0',
        method: 'notifications/resources/updated',
        params: {...(meta ? {_meta: meta} : {}), uri}
    };
}
