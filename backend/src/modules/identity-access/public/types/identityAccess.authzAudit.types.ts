// The inputs other modules pass to identity-access's authorization audit (through IdentityAccessFacade). Types only; no runtime code.

export type CertificateAuditOperation =
    | 'import'
    | 'import_existing'
    | 'update'
    | 'delete'
    | 'export'
    | 'issue_device_cert'
    | 'push';

export interface CertificateAuditInput {
    tenantId: string;
    actorId: string;
    operation: CertificateAuditOperation;
    certificateId: string;
    kind?: string;
    fingerprintSha256?: string;
    hasPrivateKey?: boolean;
    wasExisting?: boolean;
    name?: string;
    includePrivateKey?: boolean;
    shellyId?: string;
    serial?: string;
    validityDays?: number;
    jobId?: string;
    slot?: string;
    deviceCount?: number;
    target?: unknown;
}

export type CredentialAuditOperation =
    | 'set'
    | 'rotate'
    | 'clear'
    | 'reveal'
    | 'retry'
    | 'confirm_old';
export type CredentialKind =
    | 'zitadel_pat'
    | 'fm_scoped_pat'
    | 'device_credential';

export interface ReportGeneratedAuditInput {
    tenantId: string | null;
    actorId: string;
    reportType: string;
    rows?: number;
    sizeBytes?: number;
    durationMs?: number;
    /** Output filename (sanitized) — points at the artifact in uploads/reports. */
    file?: string;
}

export interface ReportDownloadedAuditInput {
    tenantId: string | null;
    actorId: string;
    file: string;
    route: string;
}

export interface CredentialAuditInput {
    tenantId: string;
    actorId: string;
    operation: CredentialAuditOperation;
    credentialKind: CredentialKind;
    targetId: string;
    userId?: string;
    purpose?: string;
    oldTokenId?: string;
    newTokenId?: string;
    count?: number;
    error?: string;
    fallbackScheduled?: boolean;
    hasJustification?: boolean;
    jobId?: string;
    pushId?: number;
    deviceCount?: number;
}

export type AlertInstanceAuditOperation =
    | 'ack'
    | 'unack'
    | 'silence'
    | 'unsilence'
    | 'resolve_manual';
