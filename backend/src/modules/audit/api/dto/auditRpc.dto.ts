/** The audit namespace and its method names, as clients send them, and the older names that reach Query and Export. */
export const AUDIT_RPC = {
    namespace: 'audit',
    config: {enabled: true},
    method: {
        Describe: 'Describe',
        Query: 'Query',
        Export: 'Export'
    },
    legacy: {
        Query: 'auditlog.query',
        Export: 'auditlog.export'
    }
} as const;

/** The authz_audit namespace and its method names, as clients send them. */
export const AUTHZ_AUDIT_RPC = {
    namespace: 'authz_audit',
    config: {enable: true},
    method: {
        Describe: 'Describe',
        List: 'List'
    }
} as const;
