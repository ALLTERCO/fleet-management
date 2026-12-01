export interface CreateCertificateCredentialInput {
    organizationId: string;
    identityId: string;
    certificateId: string;
    state: 'active' | 'pending';
}

export interface CertificateRow {
    id: string;
    fingerprint_sha256: string;
    not_before: Date | string | null;
    not_after: Date | string | null;
}
