import {createHash} from 'node:crypto';

import type {
    ElicitationOwner,
    ElicitationResult
} from '../types/aiAssistantMcpSessions.types';

export const CANCEL: ElicitationResult = {action: 'cancel'};

// Prefix keeps a client's JSON-RPC id from ever naming a prompt the server sent
const CALL_WAIT_PREFIX = 'call:';

export function callWaitId(requestId: string | number): string {
    return `${CALL_WAIT_PREFIX}${JSON.stringify(requestId)}`;
}

export function isCallWait(requestId: string): boolean {
    return requestId.startsWith(CALL_WAIT_PREFIX);
}

/** Digest of the principal; prompts, answers and waits are bound to it. */
export function bindingOf(owner: ElicitationOwner): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                owner.username,
                owner.userId ?? null,
                owner.organizationId,
                owner.credentialId ?? null
            ])
        )
        .digest('hex');
}

export function waiterKey(sessionId: string, requestId: string): string {
    return JSON.stringify([sessionId, requestId]);
}

// Payload is client-controlled and gates an action; anything malformed resolves as cancel
export function asElicitationResult(value: unknown): ElicitationResult {
    if (typeof value !== 'object' || value === null) return CANCEL;
    const {action, content} = value as Partial<ElicitationResult>;
    if (action !== 'accept' && action !== 'decline' && action !== 'cancel') {
        return CANCEL;
    }
    return typeof content === 'object' && content !== null
        ? {action, content}
        : {action};
}

export function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
