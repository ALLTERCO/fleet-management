import {createHash} from 'node:crypto';

// Claim outlives its token so an instance with a slow clock still finds it
export const CLAIM_CLOCK_SKEW_MS = 60_000;

export function digest(parts: readonly string[]): string {
    return createHash('sha256')
        .update(JSON.stringify(parts))
        .digest('hex')
        .slice(0, 32);
}

export const APPROVAL_FIELDS = {
    id: 'string',
    organizationId: 'string',
    userId: 'string',
    username: 'string',
    method: 'string',
    subject: 'string',
    scope: 'string',
    grantedAtMs: 'number',
    expiresAtMs: 'number'
} as const;

export const ROUTINE_FIELDS = {
    organizationId: 'string',
    credentialId: 'string',
    setBy: 'string',
    startedAtMs: 'number',
    expiresAtMs: 'number',
    declines: 'number',
    blocked: 'boolean'
} as const;

export const SESSION_FIELDS = {
    id: 'string',
    binding: 'string',
    elicitation: 'boolean'
} as const;

export const WAIT_FIELDS = {
    sessionId: 'string',
    requestId: 'string',
    binding: 'string',
    instanceId: 'string',
    expiresAtMs: 'number'
} as const;

export const DELIVERY_FIELDS = {
    instanceId: 'string',
    sessionId: 'string',
    requestId: 'string'
} as const;
