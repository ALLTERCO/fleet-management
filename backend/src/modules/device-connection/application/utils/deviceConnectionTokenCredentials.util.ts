import {DomainError} from '@platform/shared/errors/domainError';

// DB enforces one active credential per identity and type; the concurrent loser conflicts
const ONE_ACTIVE_CREDENTIAL = 'device_ingress_credential_one_active';

export function isOneActiveViolation(err: unknown): boolean {
    const pg = err as {code?: unknown; constraint?: unknown} | null;
    return pg?.code === '23505' && pg.constraint === ONE_ACTIVE_CREDENTIAL;
}

export function activeTokenConflict(identityId: string): DomainError {
    return new DomainError('ResourceConflict', {
        message:
            'identity already has an active token; rotate or revoke it first',
        details: {
            resourceType: 'deviceIngress.credential',
            identifier: identityId,
            reason: 'active_credential_exists'
        }
    });
}
