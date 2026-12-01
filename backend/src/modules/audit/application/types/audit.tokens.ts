// Injection tokens for the plain values audit's classes take: loggers have no
// class to inject them by.

export const AUDIT_EXPORT_CLEANUP_LOGGER = Symbol(
    'AUDIT_EXPORT_CLEANUP_LOGGER'
);
export const AUDIT_RETENTION_LOGGER = Symbol('AUDIT_RETENTION_LOGGER');
