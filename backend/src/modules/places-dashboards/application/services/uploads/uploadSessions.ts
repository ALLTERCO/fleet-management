import crypto from 'node:crypto';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    kv,
    uploadSessions
} from '@platform/redis/services/redisServices.service';

import {PlacesDashboardsUploadSessionNotFoundError} from '../../types/placesDashboardsUploadSessionNotFound.error';
import {PlacesDashboardsUploadSessionValidationError} from '../../types/placesDashboardsUploadSessionValidation.error';
import {uploadSessionLiveKey} from '../../utils/placesDashboardsUploadSessions.util';
import {
    assertChecksumMatches,
    assertChunkFits,
    assertExpectedOffset,
    assertFileName,
    assertOptionalSha256,
    assertOwner,
    assertPositiveSize,
    assertSessionNotExpired,
    assertSessionOpen,
    assertSessionOwner,
    assertUploadComplete,
    parseUploadSession
} from '../../utils/placesDashboardsUploadSessionsUploads.util';

import type {UploadSessionPort} from '@platform/redis/ports';
import type {
    UploadSession,
    UploadSessionOwner
} from '../../types/placesDashboardsUploadSessions.types';
import type {
    AppendUploadChunkInput,
    BeginUploadSessionInput,
    FinalizeUploadSessionInput
} from '../../types/placesDashboardsUploadSessionsUploads.types';

/** What UploadSessions offers its takers: its members are all static. */
type UploadSessionsContract = {};

/** The upload session store: sessions live in redis under their id until they expire. */
@Injectable()
export class UploadSessions implements UploadSessionsContract {
    public static async beginUploadSession(
        input: BeginUploadSessionInput,
        store: UploadSessionPort = uploadSessions
    ): Promise<UploadSession> {
        const now = Date.now();
        const session = UploadSessions.createUploadSession(input, now);
        await UploadSessions.saveUploadSession(session, store);
        return session;
    }

    public static async appendUploadChunk(
        input: AppendUploadChunkInput,
        store: UploadSessionPort = uploadSessions
    ): Promise<UploadSession> {
        const session = await UploadSessions.loadOpenSession(
            input.sessionId,
            input.owner,
            store
        );
        assertExpectedOffset(session, input.offsetBytes);
        assertChunkFits(session, input.chunkBytes);
        const next = {
            ...session,
            offsetBytes: session.offsetBytes + input.chunkBytes,
            updatedAt: Date.now()
        };
        await UploadSessions.saveUploadSession(next, store);
        return next;
    }

    public static async finalizeUploadSession(
        input: FinalizeUploadSessionInput,
        store: UploadSessionPort = uploadSessions
    ): Promise<UploadSession> {
        const session = await UploadSessions.loadOpenSession(
            input.sessionId,
            input.owner,
            store
        );
        assertUploadComplete(session);
        assertChecksumMatches(session, input.sha256);
        const next = {
            ...session,
            status: 'finalized' as const,
            updatedAt: Date.now()
        };
        await UploadSessions.saveUploadSession(next, store);
        return next;
    }

    public static async cancelUploadSession(
        sessionId: string,
        owner: UploadSessionOwner,
        store: UploadSessionPort = uploadSessions
    ): Promise<UploadSession> {
        const session = await UploadSessions.loadOpenSession(
            sessionId,
            owner,
            store
        );
        const next = {
            ...session,
            status: 'cancelled' as const,
            updatedAt: Date.now()
        };
        await UploadSessions.saveUploadSession(next, store);
        return next;
    }

    private static createUploadSession(
        input: BeginUploadSessionInput,
        now: number
    ): UploadSession {
        assertOwner(input.owner);
        assertFileName(input.fileName);
        assertPositiveSize(input.sizeBytes);
        assertOptionalSha256(input.expectedSha256);
        return {
            id: input.id ?? crypto.randomUUID(),
            kind: input.kind,
            owner: input.owner,
            fileName: input.fileName,
            sizeBytes: input.sizeBytes,
            offsetBytes: 0,
            expectedSha256: input.expectedSha256,
            contentType: input.contentType,
            target: input.target,
            options: input.options,
            status: 'open',
            createdAt: now,
            updatedAt: now,
            expiresAt: now + tuning.upload.sessionTtlMs
        };
    }

    private static async loadOpenSession(
        sessionId: string,
        owner: UploadSessionOwner,
        store: UploadSessionPort
    ): Promise<UploadSession> {
        const session = await UploadSessions.loadUploadSession(
            sessionId,
            store
        );
        if (!session) throw new PlacesDashboardsUploadSessionNotFoundError();
        assertSessionOwner(session, owner);
        assertSessionOpen(session);
        assertSessionNotExpired(session);
        return session;
    }

    public static async loadUploadSession(
        sessionId: string,
        store: UploadSessionPort = uploadSessions
    ): Promise<UploadSession | null> {
        if (!sessionId)
            throw new PlacesDashboardsUploadSessionValidationError(
                'sessionId required'
            );
        const raw = await store.get(sessionId);
        if (!raw) return null;
        return parseUploadSession(raw);
    }

    public static async saveUploadSession(
        session: UploadSession,
        store: UploadSessionPort = uploadSessions
    ): Promise<void> {
        const ttlSec = Math.max(
            1,
            Math.ceil((session.expiresAt - Date.now()) / 1000)
        );
        await store.set(session.id, JSON.stringify(session), ttlSec);
        if (store === uploadSessions) {
            await kv.set(
                uploadSessionLiveKey(session.id),
                String(session.expiresAt),
                ttlSec
            );
        }
    }

    public static async uploadSessionExpiryForCleanup(
        sessionId: string,
        store: UploadSessionPort = uploadSessions
    ): Promise<number | null> {
        const session = await UploadSessions.loadUploadSession(
            sessionId,
            store
        );
        if (session) return session.expiresAt;
        if (store !== uploadSessions) return null;

        // KV reads surface Redis errors; cleanup must not mistake an unavailable store for expiry
        const liveUntil = await kv.get(uploadSessionLiveKey(sessionId));
        if (liveUntil === null) return null;
        const parsed = Number(liveUntil);
        return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
    }
}
