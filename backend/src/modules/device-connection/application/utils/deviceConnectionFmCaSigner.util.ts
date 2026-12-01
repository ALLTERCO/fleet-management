import {DomainError} from '@platform/shared/errors/domainError';

// Reject truncated PEM so openssl errors don't leak as "CSR validation failed".
const CSR_PEM_ENVELOPE =
    /-----BEGIN CERTIFICATE REQUEST-----[\s\S]+-----END CERTIFICATE REQUEST-----/;

export function assertCsrPemEnvelope(pem: string): void {
    if (!CSR_PEM_ENVELOPE.test(pem)) {
        throw DomainError.invalidParams(
            'CSR parse failed: PEM envelope must include both BEGIN and END CERTIFICATE REQUEST markers'
        );
    }
}

// A '/', '=' or newline in an openssl -subj or ext value would inject DN components
const OPENSSL_SAFE_NAME = /^[A-Za-z0-9_-]+$/;

export function assertOpensslSafeName(value: string, label: string): void {
    // typeof guard first: regex.test(undefined) passes as 'undefined', stamping O=undefined
    if (typeof value !== 'string' || !OPENSSL_SAFE_NAME.test(value)) {
        throw DomainError.invalidParams(
            `${label} must match [A-Za-z0-9_-]+ — refusing to interpolate into openssl args`
        );
    }
}
