import fs from 'node:fs/promises';

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {incrementLabeledCounter} from '@platform/observability/Observability';
import {uploadQuota} from '@platform/redis/services/redisServices.service';
import {DomainError} from '@platform/shared/errors/domainError';
import {getLogger} from '@platform/shared/services/logging/logger';

import {effectiveUserSessionCap} from '../../utils/placesDashboardsUploadQuota.util';
import {uploadStagingRoot} from './uploadCleanup';

import type {UploadSessionOwner} from '../../types/placesDashboardsUploadSessions.types';

type UploadQuotaRefusal =
    | 'user_sessions'
    | 'org_bytes'
    | 'declared_size'
    | 'disk_low';

interface UploadQuotaRequest {
    userId: string;
    organizationId: string | null;
    sessionId: string;
    bytes: number;
    expiresAtMs: number;
    largestUploadBytes: number;
}

/** What UploadQuota offers its takers. */
interface UploadQuotaContract
    extends Pick<
        UploadQuota,
        'acquireUploadQuota' | 'releaseUploadQuota' | 'extendUploadQuota'
    > {}

@Injectable()
export class UploadQuota implements UploadQuotaContract {
    private readonly logger = getLogger('upload-quota');

    // Free space on this node's staging disk; null when it cannot be read.
    private async freeStagingBytes(): Promise<number | null> {
        try {
            const stats = await fs.statfs(uploadStagingRoot);
            return Number(stats.bavail) * Number(stats.bsize);
        } catch (error) {
            this.logger.warn(
                'Free disk space unreadable, quota uses the setting',
                {
                    err: error
                }
            );
            return null;
        }
    }

    // A begin that cannot be counted is refused with a stable reason.
    async acquireUploadQuota(request: UploadQuotaRequest): Promise<void> {
        const configuredSessions = tuning.upload.maxOpenSessionsPerUser;
        const orgCap = request.organizationId
            ? tuning.upload.maxOpenBytesPerOrg
            : 0;
        if (configuredSessions <= 0 && orgCap <= 0) return;
        if (orgCap > 0 && request.bytes > orgCap)
            UploadQuota.refuse('declared_size');

        const userCap = effectiveUserSessionCap(
            configuredSessions,
            configuredSessions > 0 ? await this.freeStagingBytes() : null,
            request.largestUploadBytes
        );
        if (userCap === 0) UploadQuota.refuse('disk_low');

        const result = await uploadQuota
            .acquire({
                userKey: request.userId,
                orgId: request.organizationId,
                sessionId: request.sessionId,
                bytes: request.bytes,
                nowMs: Date.now(),
                expiresAtMs: request.expiresAtMs,
                maxUserSessions: userCap,
                maxOrgBytes: orgCap > 0 ? orgCap : null
            })
            .catch((error: unknown) => {
                this.logger.error('Upload quota store failed', {err: error});
                throw new DomainError('ServiceUnavailable', {
                    details: {
                        resourceType: 'file_upload_quota',
                        reason: 'store_unavailable'
                    }
                });
            });
        if (!result.ok) UploadQuota.refuse(result.reason, result.retryAfterMs);
    }

    // A missed release only holds the slot until the session would have expired.
    async releaseUploadQuota(session: {
        id: string;
        sizeBytes: number;
        owner: UploadSessionOwner;
    }): Promise<void> {
        if (!session.owner.userId) return;
        try {
            await uploadQuota.release(
                {
                    userKey: session.owner.userId,
                    orgId: session.owner.organizationId ?? null
                },
                session.id,
                session.sizeBytes
            );
        } catch (error) {
            this.logger.warn('Upload quota release failed for %s', session.id, {
                err: error
            });
        }
    }

    // A slow finalize must not lose its slot to the begin-time expiry.
    async extendUploadQuota(session: {
        id: string;
        sizeBytes: number;
        expiresAt: number;
        owner: UploadSessionOwner;
    }): Promise<void> {
        if (!session.owner.userId) return;
        try {
            await uploadQuota.extend(
                {
                    userKey: session.owner.userId,
                    orgId: session.owner.organizationId ?? null
                },
                session.id,
                session.sizeBytes,
                session.expiresAt
            );
        } catch (error) {
            this.logger.warn('Upload quota extend failed for %s', session.id, {
                err: error
            });
        }
    }

    private static refuse(
        reason: UploadQuotaRefusal,
        retryAfterMs?: number
    ): never {
        incrementLabeledCounter('upload_quota_refused_total', {
            reason
        });
        throw new DomainError('RateLimitExceeded', {
            details: {
                resourceType: 'file_upload_quota',
                reason,
                ...(retryAfterMs === undefined ? {} : {retryAfterMs})
            }
        });
    }
}
