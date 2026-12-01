export interface DeletionRecord {
    schemaVersion: 1;
    deploymentId: string;
    organizationId: string;
    operationId: string;
    generation: string;
    scopeVersion: 2;
    requestedBy: string;
    verifiedIssuer: string;
    keyDigest: string;
    intentDigest: string;
    recoveryDigest: string;
    requestedAt: string;
}
