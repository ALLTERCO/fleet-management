/** Job records live in the kv store with a 24h TTL matching the file's owner-bind lifetime */

import {Injectable} from '@nestjs/common';
import {kv} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    cancelMarkerKey,
    isTerminalStatus,
    jobKey,
    requestKey,
    sameExportOwner,
    stampedProgress
} from '../../utils/energyExportJobStore.util';
import {
    reportArtifactExpiresAt,
    reportArtifactTtlSec
} from '../ports/reportSettings.slot';

import type {
    ExportArtifacts,
    ExportJob,
    ExportJobOwner,
    ExportJobStatus,
    ExportManifest,
    ExportProgress
} from '../../../public/types/energy.exportJob.types';
import type {
    ExportJobFailure,
    ExportJobSuccess
} from '../../types/energyExportJobStore.types';

export type {
    ExportArtifacts,
    ExportJob,
    ExportJobOwner,
    ExportJobStatus,
    ExportManifest,
    ExportProgress
};

// Spans any running report; a node that died mid-claim frees it by expiry.
const JOB_KEY_TTL_SEC = 3600;

// Three lost races in a row is already past real contention.
const CLAIM_ATTEMPTS = 3;

// A progress write that keeps losing to concurrent writers is stale anyway.
const PROGRESS_WRITE_ATTEMPTS = 3;

async function isCancelMarked(jobId: string): Promise<boolean> {
    return (await kv.get(cancelMarkerKey(jobId))) !== null;
}

async function save(job: ExportJob): Promise<void> {
    await kv.set(
        jobKey(job.jobId),
        JSON.stringify(job),
        reportArtifactTtlSec()
    );
}

/** Atomic claim so identical requests share one run; finished jobs release it by CAS */
export async function claimExportJobKey(
    fingerprint: string,
    jobId: string
): Promise<string> {
    const key = requestKey(fingerprint);
    for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
        if (await kv.setIfAbsent(key, jobId, JOB_KEY_TTL_SEC)) return jobId;
        const held = await kv.get(key);
        // Expired between the two calls — go round and claim the free key.
        if (held === null) continue;
        if (held === jobId) return jobId;
        const previous = await getExportJob(held);
        if (previous && !isTerminalStatus(previous.status)) return held;
        if (await kv.compareAndSet(key, held, jobId, JOB_KEY_TTL_SEC)) {
            return jobId;
        }
    }
    // Never hand back an id whose record this call did not verify.
    return jobId;
}

/** Give the fingerprint up, but only while this job still holds it. */
export async function releaseExportJobKey(
    fingerprint: string,
    jobId: string
): Promise<void> {
    await kv.compareAndDelete(requestKey(fingerprint), jobId);
}

/** Drops a record that will never run (collapsed duplicate or refused request) */
export async function deleteExportJob(jobId: string): Promise<void> {
    await kv.delete(jobKey(jobId));
}

export async function createExportJob(owner: ExportJobOwner): Promise<void> {
    await save({
        ...owner,
        status: 'pending',
        expiresAt: reportArtifactExpiresAt(),
        progress: stampedProgress({currentPhase: 'queued'})
    });
}

// False when cancelled; re-checks the marker after writing to roll back a raced cancel
export async function markExportReady(
    result: ExportJobSuccess
): Promise<boolean> {
    const previous = await getExportJob(result.jobId);
    if (
        previous?.status === 'cancelled' ||
        (await isCancelMarked(result.jobId))
    ) {
        return false;
    }
    await save({
        ...previous,
        ...result,
        status: 'ready',
        manifest:
            result.manifest ??
            buildManifest({
                artifacts: result.artifacts,
                bytes: result.bytes,
                expiresAt: previous?.expiresAt
            }),
        progress: stampedProgress(
            {
                ...previous?.progress,
                rowsWritten: previous?.progress?.rowsWritten,
                bytesWritten: result.bytes,
                currentPhase: 'ready',
                percent: 100
            },
            previous?.progress
        )
    });
    if (await isCancelMarked(result.jobId)) {
        await writeCancelled(
            result.jobId,
            result.userId,
            result.organizationId
        );
        return false;
    }
    return true;
}

// False when already cancelled, so the caller suppresses the failed event
export async function markExportFailed(
    failure: ExportJobFailure
): Promise<boolean> {
    const previous = await getExportJob(failure.jobId);
    if (
        previous?.status === 'cancelled' ||
        (await isCancelMarked(failure.jobId))
    ) {
        return false;
    }
    await save({
        ...previous,
        ...failure,
        status: 'failed',
        progress: stampedProgress(
            {...previous?.progress, currentPhase: 'failed'},
            previous?.progress
        )
    });
    return true;
}

export async function getExportJob(jobId: string): Promise<ExportJob | null> {
    const raw = await kv.get(jobKey(jobId));
    return raw ? (JSON.parse(raw) as ExportJob) : null;
}

export async function cancelExportJob(
    owner: ExportJobOwner
): Promise<ExportJob | null> {
    const previous = await getExportJob(owner.jobId);
    if (!previous || !sameExportOwner(previous, owner)) return null;
    if (previous.status === 'ready' || previous.status === 'failed') {
        return previous;
    }
    // Marker first, so a concurrent ready write sees it on its re-check and rolls back
    await kv.set(cancelMarkerKey(owner.jobId), '1', reportArtifactTtlSec());
    const cancelled = {
        ...previous,
        status: 'cancelled' as const,
        progress: stampedProgress(
            {...previous.progress, currentPhase: 'cancelled'},
            previous.progress
        )
    };
    await save(cancelled);
    return cancelled;
}

async function writeCancelled(
    jobId: string,
    userId: string,
    organizationId: string | null
): Promise<void> {
    const previous = await getExportJob(jobId);
    await save({
        jobId,
        userId,
        organizationId,
        ...previous,
        status: 'cancelled',
        progress: stampedProgress(
            {...previous?.progress, currentPhase: 'cancelled'},
            previous?.progress
        )
    });
}

export async function isExportCancelled(jobId: string): Promise<boolean> {
    return (
        (await isCancelMarked(jobId)) ||
        (await getExportJob(jobId))?.status === 'cancelled'
    );
}

function buildManifest(input: {
    artifacts?: ExportArtifacts;
    bytes: number;
    expiresAt?: string;
}): ExportManifest {
    return {
        ...input.artifacts,
        bytes: input.bytes,
        expiresAt: input.expiresAt ?? reportArtifactExpiresAt()
    };
}

/** What ExportJobStore offers its takers. */
interface ExportJobStoreContract
    extends Pick<ExportJobStore, 'updateExportProgress'> {}

@Injectable()
export class ExportJobStore implements ExportJobStoreContract {
    private readonly logger = getLogger('exportJobStore');

    /** Conditional write so a job finished between read and write is not reset to pending */
    async updateExportProgress(
        owner: ExportJobOwner,
        progress: ExportProgress
    ): Promise<void> {
        for (let attempt = 0; attempt < PROGRESS_WRITE_ATTEMPTS; attempt++) {
            const key = jobKey(owner.jobId);
            const raw = await kv.get(key);
            if (!raw) return;
            const previous = JSON.parse(raw) as ExportJob;
            if (!sameExportOwner(previous, owner)) return;
            if (isTerminalStatus(previous.status)) {
                this.logger.debug(
                    'dropping progress for %s: already %s',
                    owner.jobId,
                    previous.status
                );
                return;
            }
            const next: ExportJob = {
                ...previous,
                progress: stampedProgress(
                    {...previous.progress, ...progress},
                    previous.progress
                )
            };
            const written = await kv.compareAndSet(
                key,
                raw,
                JSON.stringify(next),
                reportArtifactTtlSec()
            );
            if (written) return;
        }
        this.logger.debug(
            'dropping progress for %s: record kept changing under the write',
            owner.jobId
        );
    }
}
