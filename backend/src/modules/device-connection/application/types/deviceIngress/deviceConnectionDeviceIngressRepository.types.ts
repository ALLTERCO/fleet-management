import type {
    DeviceIngressCredentialState,
    DeviceIngressCredentialType,
    DeviceIngressIdentityState,
    DeviceIngressProfileId,
    DeviceIngressRejectionReason,
    DeviceIngressRejectionSeverity,
    DeviceIngressRiskLevel,
    DeviceIngressScopeKind,
    DeviceIngressSecurityModel,
    DeviceIngressSubjectType,
    DeviceIngressTransport
} from '@contracts/deviceIngress';

// A page of rows plus the windowed total, so callers report the real count.
export interface ListPage<T> {
    items: T[];
    total: number;
}

// One borrowed connection inside BEGIN/COMMIT, so ordered statements share it.
export interface DeviceIngressTx {
    queryRows<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
}

export interface DeviceIngressRepositoryDeps {
    queryRows<T = unknown>(
        sql: string,
        params?: readonly unknown[]
    ): Promise<T[]>;
}

// Only writes spanning statements need a transaction; single-statement callers need none
export interface DeviceIngressTransactionDeps
    extends DeviceIngressRepositoryDeps {
    transaction<T>(fn: (tx: DeviceIngressTx) => Promise<T>): Promise<T>;
}

export interface DeviceIngressIdentity {
    id: string;
    organizationId: string;
    subjectType: DeviceIngressSubjectType;
    subjectId: string;
    displayName: string;
    securityModel: DeviceIngressSecurityModel;
    transport: DeviceIngressTransport;
    riskLevel: DeviceIngressRiskLevel;
    status: DeviceIngressIdentityState;
    expectedExternalId: string | null;
    scopeKind: DeviceIngressScopeKind | null;
    scopeRef: string | null;
    reportedExternalIds: string[];
    lastSeenAt: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface DeviceIngressCredential {
    id: string;
    organizationId: string;
    identityId: string;
    credentialType: DeviceIngressCredentialType;
    state: DeviceIngressCredentialState;
    tokenPrefix: string | null;
    certificateId: string | null;
    certificateFingerprint: string | null;
    notBefore: string | null;
    notAfter: string | null;
    lastUsedAt: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface DeviceIngressLookupCredential extends DeviceIngressCredential {
    identitySecurityModel: DeviceIngressSecurityModel;
    identityTransport: DeviceIngressTransport;
    identityRiskLevel: DeviceIngressRiskLevel;
    identityStatus: DeviceIngressIdentityState;
    identityExpectedExternalId: string | null;
    identityScopeKind: DeviceIngressScopeKind | null;
    identityScopeRef: string | null;
}

export interface DeviceIngressTokenLookupCredential
    extends DeviceIngressLookupCredential {
    tokenHash: string | null;
}

export interface DeviceIngressWaitingRoomEntry {
    id: string;
    organizationId: string;
    state: 'open' | 'approved' | 'rejected' | 'expired';
    reportedExternalId: string;
    observedTransport: string;
    securityModel: string;
    riskLevel: string;
    profileId: DeviceIngressProfileId | null;
    safeDetail: Record<string, unknown>;
    firstSeenAt: string;
    lastSeenAt: string;
    attemptCount: number;
    approvedIdentityId: string | null;
    approvedAt: string | null;
    rejectedAt: string | null;
    rejectionReason: string | null;
    // Cert chains to the FM CA but device is new: flagged for one-click approve, not auto-added
    trustedCa: boolean;
}

export interface EnsureApprovedFleetDeviceInput {
    organizationId: string;
    reportedExternalId: string;
    jdoc?: Record<string, unknown>;
    // Only an operator's approval may lift a deny; a device's own connect never does
    overrideDenied: boolean;
    // Connected with a credential; stamps the ratchet that blocks credential-less use of the id
    credentialProven?: boolean;
}

export interface EnsureApprovedFleetDeviceResult {
    externalId: string;
    organizationId: string;
}

export interface DeviceIngressRejection {
    id: string;
    organizationId: string;
    identityId: string | null;
    credentialId: string | null;
    waitingRoomId: string | null;
    reasonCode: DeviceIngressRejectionReason;
    severity: DeviceIngressRejectionSeverity;
    reportedExternalId: string | null;
    observedTransport: string | null;
    safeDetail: Record<string, unknown>;
    createdAt: string;
    resolvedAt: string | null;
    resolvedBy: string | null;
    resolutionNote: string | null;
}

export interface DeviceIngressSetupSession {
    id: string;
    organizationId: string;
    reportedExternalId: string;
    profileId: DeviceIngressProfileId;
    status: 'planned' | 'applied' | 'partial' | 'failed' | 'expired';
    applyMethod: string | null;
    bundle: Record<string, unknown>;
    errorCode: string | null;
    errorMessage: string | null;
    bundleFetchCount: number;
    expiresAt: string;
    createdAt: string;
    updatedAt: string;
}

export interface CreateIdentityInput {
    organizationId: string;
    subjectType: DeviceIngressSubjectType;
    subjectId: string;
    displayName: string;
    securityModel: DeviceIngressSecurityModel;
    transport: DeviceIngressTransport;
    riskLevel: DeviceIngressRiskLevel;
    status?: DeviceIngressIdentityState;
    expectedExternalId?: string | null;
    scopeKind?: DeviceIngressScopeKind | null;
    scopeRef?: string | null;
}

export interface CreateCredentialInput {
    organizationId: string;
    identityId: string;
    credentialType: DeviceIngressCredentialType;
    state: DeviceIngressCredentialState;
    tokenHash?: string | null;
    tokenPrefix?: string | null;
    certificateId?: string | null;
    certificateFingerprint?: string | null;
    notBefore?: string | null;
    notAfter?: string | null;
}

export interface DeviceIngressExpiringCredential
    extends DeviceIngressCredential {
    expectedExternalId: string | null;
}

// Enrollment tokens: org-scoped, time-boxed, no device identity, so a separate table
export interface EnrollmentToken {
    id: string;
    organizationId: string;
    tokenPrefix: string;
    preferredProfileId: DeviceIngressProfileId | null;
    state: 'active' | 'consumed' | 'revoked';
    maxUses: number;
    useCount: number;
    notAfter: string;
    createdBy: string | null;
    createdAt: string;
    updatedAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
}

// A device that spent a use of an enrollment link, and how it connected.
export interface EnrollmentUse {
    reportedExternalId: string;
    observedTransport: DeviceIngressTransport;
}

export interface CreateEnrollmentTokenInput {
    organizationId: string;
    tokenHash: string;
    tokenPrefix: string;
    preferredProfileId: DeviceIngressProfileId | null;
    maxUses: number;
    notAfter: string;
    createdBy: string | null;
    activeCap?: number;
    validityMinutes?: number;
}

export interface BulkConnectionRecord {
    id: string;
    createdAt: string;
    organizationId: string;
    identityId: string | null;
    credentialId: string | null;
    reportedExternalId: string | null;
    observedTransport: string;
    result: string;
    reasonCode: string | null;
    remoteAddressHash: string | null;
    safeDetail: Record<string, unknown>;
    userAgent: string | null;
}

export interface BulkDisconnectRecord {
    id: string;
    organizationId: string;
    reason: string;
    disconnectedAt: string;
}

export interface RecordRejectionInput {
    organizationId: string;
    identityId?: string | null;
    credentialId?: string | null;
    waitingRoomId?: string | null;
    reasonCode: DeviceIngressRejectionReason;
    severity: DeviceIngressRejectionSeverity;
    reportedExternalId?: string | null;
    observedTransport?: string | null;
    safeDetail?: Record<string, unknown>;
}

export interface CreateSetupSessionInput {
    organizationId: string;
    reportedExternalId: string;
    profileId: DeviceIngressProfileId;
    bundle: Record<string, unknown>;
    expiresAt: string;
}
