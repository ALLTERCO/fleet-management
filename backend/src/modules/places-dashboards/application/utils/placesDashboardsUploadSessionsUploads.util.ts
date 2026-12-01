import {PlacesDashboardsUploadSessionConflictError} from '../types/placesDashboardsUploadSessionConflict.error';
import {PlacesDashboardsUploadSessionNotFoundError} from '../types/placesDashboardsUploadSessionNotFound.error';
import {PlacesDashboardsUploadSessionValidationError} from '../types/placesDashboardsUploadSessionValidation.error';
import {isUploadSession} from './placesDashboardsUploadSessions.util';

import type {
    UploadSession,
    UploadSessionOwner
} from '../types/placesDashboardsUploadSessions.types';

export function parseUploadSession(raw: string): UploadSession {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new PlacesDashboardsUploadSessionValidationError(
            'Stored upload session invalid'
        );
    }
    if (!isUploadSession(parsed)) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'Stored upload session invalid'
        );
    }
    return parsed;
}

export function assertOwner(owner: UploadSessionOwner): void {
    if (!owner.userId && !owner.username) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'owner identity required'
        );
    }
}

export function assertFileName(fileName: string): void {
    if (!fileName.trim() || fileName.includes('..')) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'safe fileName required'
        );
    }
}

export function assertPositiveSize(sizeBytes: number): void {
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'positive sizeBytes required'
        );
    }
}

export function assertOptionalSha256(value: string | undefined): void {
    if (value === undefined) return;
    if (!/^[a-f0-9]{64}$/i.test(value)) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'expectedSha256 invalid'
        );
    }
}

export function assertExpectedOffset(
    session: UploadSession,
    offsetBytes: number
): void {
    if (offsetBytes !== session.offsetBytes) {
        throw new PlacesDashboardsUploadSessionConflictError(
            `Expected offset ${session.offsetBytes}, got ${offsetBytes}`
        );
    }
}

export function assertChunkFits(
    session: UploadSession,
    chunkBytes: number
): void {
    if (!Number.isSafeInteger(chunkBytes) || chunkBytes <= 0) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'positive chunkBytes required'
        );
    }
    if (session.offsetBytes + chunkBytes > session.sizeBytes) {
        throw new PlacesDashboardsUploadSessionValidationError(
            'chunk exceeds session size'
        );
    }
}

export function assertUploadComplete(session: UploadSession): void {
    if (session.offsetBytes !== session.sizeBytes) {
        throw new PlacesDashboardsUploadSessionConflictError(
            'Upload session is incomplete'
        );
    }
}

export function assertChecksumMatches(
    session: UploadSession,
    sha256: string
): void {
    assertOptionalSha256(sha256);
    if (session.expectedSha256 && session.expectedSha256 !== sha256) {
        throw new PlacesDashboardsUploadSessionConflictError(
            'Upload checksum mismatch'
        );
    }
}

export function assertSessionOwner(
    session: UploadSession,
    owner: UploadSessionOwner
): void {
    if (session.owner.userId && session.owner.userId !== owner.userId) {
        throw new PlacesDashboardsUploadSessionNotFoundError();
    }
    if (session.owner.username && session.owner.username !== owner.username) {
        throw new PlacesDashboardsUploadSessionNotFoundError();
    }
    if (session.owner.organizationId !== owner.organizationId) {
        throw new PlacesDashboardsUploadSessionNotFoundError();
    }
    if (session.owner.credentialId !== owner.credentialId) {
        throw new PlacesDashboardsUploadSessionNotFoundError();
    }
}

export function requireOwnedUploadSession(
    session: UploadSession | null,
    owner: UploadSessionOwner
): UploadSession {
    if (!session) throw new PlacesDashboardsUploadSessionNotFoundError();
    assertSessionOwner(session, owner);
    assertSessionNotExpired(session);
    return session;
}

export function assertSessionOpen(session: UploadSession): void {
    if (session.status !== 'open') {
        throw new PlacesDashboardsUploadSessionConflictError(
            'Upload session is not open'
        );
    }
}

export function assertSessionNotExpired(session: UploadSession): void {
    if (session.expiresAt <= Date.now()) {
        throw new PlacesDashboardsUploadSessionNotFoundError();
    }
}
