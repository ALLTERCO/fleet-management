// Signed short-lived token binding user, org, method and params to the previewed write

import crypto from 'node:crypto';

import {getJwtToken} from '@platform/config/jwtSecret';

import {
    PURPOSE,
    TTL_SEC,
    timingSafeEqual
} from '../../utils/aiAssistantWriteConfirmation.util';

import type {
    VerifiedWrite,
    WriteAction
} from '../../types/aiAssistantWriteConfirmation.types';
import type {TokenPayload} from '../../types/aiAssistantWriteConfirmationAi.types';

function mac(payload: string): string {
    return crypto
        .createHmac('sha256', getJwtToken())
        .update(PURPOSE + payload)
        .digest('base64url');
}

export function signWriteConfirmation(action: WriteAction): string {
    const iat = Math.floor(Date.now() / 1000);
    const payload: TokenPayload = {...action, iat, exp: iat + TTL_SEC};
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
        'base64url'
    );
    return `${encoded}.${mac(encoded)}`;
}

// Returns the bound action or throws if expired, tampered, or from a different user
export function verifyWriteConfirmation(
    token: unknown,
    caller: {
        username: string;
        organizationId: string | null;
        credentialId?: string;
    }
): VerifiedWrite {
    if (typeof token !== 'string') {
        throw new Error('confirmationToken required');
    }
    const [encoded, signature, extra] = token.split('.');
    if (!encoded || !signature || extra !== undefined) {
        throw new Error('malformed confirmationToken');
    }
    if (!timingSafeEqual(signature, mac(encoded))) {
        throw new Error('invalid confirmationToken signature');
    }
    let payload: TokenPayload;
    try {
        payload = JSON.parse(
            Buffer.from(encoded, 'base64url').toString('utf8')
        ) as TokenPayload;
    } catch {
        throw new Error('malformed confirmationToken');
    }
    if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') {
        throw new Error('malformed confirmationToken');
    }
    if (payload.exp < Math.floor(Date.now() / 1000)) {
        throw new Error('confirmationToken expired — prepare again');
    }
    if (payload.username !== caller.username) {
        throw new Error('confirmationToken was issued for a different user');
    }
    if (payload.organizationId !== caller.organizationId) {
        throw new Error(
            'confirmationToken was issued for a different organization'
        );
    }
    if (payload.credentialId !== caller.credentialId) {
        throw new Error(
            'confirmationToken was issued for a different credential'
        );
    }
    return {
        credentialId: payload.credentialId,
        idempotencyKey: payload.idempotencyKey,
        method: payload.method,
        params: payload.params,
        username: payload.username,
        organizationId: payload.organizationId,
        issuedAtMs: payload.iat * 1000,
        expiresAtMs: payload.exp * 1000
    };
}
