import {createHmac} from 'node:crypto';

import type {NodeRedEditorIdentity} from '../types/automationEditorUserToken.types';

/** The header Node-RED's adminAuth.tokenHeader reads. */
export const NODE_RED_USER_HEADER = 'x-fm-node-red-user';

/** The name Fleet Manager's own server-side admin API calls carry. */
export const NODE_RED_SERVER_IDENTITY: NodeRedEditorIdentity = {
    username: 'fleet-manager'
};

// Short on purpose: the proxy signs a fresh token for every request.
const USER_TOKEN_LIFETIME_MS = 5 * 60_000;

function encodedPayload(
    identity: NodeRedEditorIdentity,
    nowMs: number
): string {
    const payload = {
        u: identity.username,
        ...(identity.displayName ? {n: identity.displayName} : {}),
        exp: nowMs + USER_TOKEN_LIFETIME_MS
    };
    return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

function signature(payload: string, secret: string): string {
    return createHmac('sha256', secret).update(payload).digest('base64url');
}

/** A user token for Node-RED, signed with the given proxy secret. */
export function signNodeRedUserToken(
    identity: NodeRedEditorIdentity,
    signing: {secret: string; nowMs?: number}
): string {
    const payload = encodedPayload(identity, signing.nowMs ?? Date.now());
    return `${payload}.${signature(payload, signing.secret)}`;
}
