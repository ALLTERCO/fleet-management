import {DomainError} from '@platform/shared/errors/domainError';

export function unavailable(message: string): DomainError {
    return new DomainError('ValidationFailed', {
        message,
        field: 'gasConversion'
    });
}
