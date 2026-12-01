import type {UploadSession} from '../types/placesDashboardsUploadSessions.types';

const UPLOAD_SESSION_LIVE_PREFIX = 'file-transfer:session-live:';

export function uploadSessionLiveKey(sessionId: string): string {
    return `${UPLOAD_SESSION_LIVE_PREFIX}${sessionId}`;
}

export function isUploadSession(value: unknown): value is UploadSession {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const record = value as Record<string, unknown>;
    const owner = record.owner as Record<string, unknown> | null;
    return (
        typeof record.id === 'string' &&
        typeof record.kind === 'string' &&
        owner !== null &&
        typeof owner === 'object' &&
        (owner.organizationId === undefined ||
            typeof owner.organizationId === 'string') &&
        (owner.userId === undefined || typeof owner.userId === 'string') &&
        (owner.username === undefined || typeof owner.username === 'string') &&
        (owner.credentialId === undefined ||
            typeof owner.credentialId === 'string') &&
        typeof record.fileName === 'string' &&
        typeof record.sizeBytes === 'number' &&
        typeof record.offsetBytes === 'number' &&
        (record.status === 'open' ||
            record.status === 'finalizing' ||
            record.status === 'finalized' ||
            record.status === 'cancelled' ||
            record.status === 'outcome_unknown') &&
        typeof record.createdAt === 'number' &&
        typeof record.updatedAt === 'number' &&
        typeof record.expiresAt === 'number'
    );
}
