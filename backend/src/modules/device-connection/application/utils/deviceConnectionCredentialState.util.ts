import {DomainError} from '@platform/shared/errors/domainError';

import type {DeviceIngressCredentialState} from '@contracts/deviceIngress';

const ALLOWED_TRANSITIONS: Record<
    DeviceIngressCredentialState,
    readonly DeviceIngressCredentialState[]
> = {
    active: ['pending', 'expired', 'revoked', 'superseded'],
    // A finalize supersedes every older active-or-pending key of the identity, not only active
    pending: ['active', 'expired', 'revoked', 'superseded'],
    expired: ['revoked'],
    revoked: [],
    superseded: ['revoked']
};

export function assertCredentialTransition(input: {
    from: DeviceIngressCredentialState;
    to: DeviceIngressCredentialState;
}): void {
    if (input.from === input.to) return;
    if (ALLOWED_TRANSITIONS[input.from].includes(input.to)) return;
    throw DomainError.invalidParams(
        `invalid credential transition ${input.from} -> ${input.to}`
    );
}

export function credentialAcceptsHandshake(
    state: DeviceIngressCredentialState
): boolean {
    return state === 'active' || state === 'pending';
}

export function credentialRequiresRotation(
    state: DeviceIngressCredentialState
): boolean {
    return state === 'expired' || state === 'superseded';
}
