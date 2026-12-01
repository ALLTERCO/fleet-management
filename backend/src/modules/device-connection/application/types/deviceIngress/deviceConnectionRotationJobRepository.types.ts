import type {
    RotationJobErrorCode,
    RotationJobState
} from './deviceConnectionRotationJobState.types';

export interface RotationJob {
    id: string;
    organizationId: string;
    batchId: string;
    identityId: string;
    oldCredentialId: string;
    newCredentialId: string | null;
    state: RotationJobState;
    errorCode: RotationJobErrorCode | null;
    sentAt: string | null;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    // Null when the identity row is gone, or when the query did not join it.
    expectedExternalId: string | null;
}

export interface RotationCandidate {
    identityId: string;
    identityStatus: string | null;
    activeTokenCredentialId: string | null;
    hasOpenJob: boolean;
}
