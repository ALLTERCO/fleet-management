import {DomainError} from '@platform/shared/errors/domainError';

/** A `ServiceUnavailable` domain error naming the service and, when known, why. */
export function serviceUnavailable(
    service: string,
    reason?: string
): DomainError {
    const details: Record<string, unknown> = {service};
    if (reason !== undefined) details.reason = reason;
    return new DomainError('ServiceUnavailable', {
        message: reason
            ? `${service} unavailable: ${reason}`
            : `${service} unavailable`,
        details
    });
}
