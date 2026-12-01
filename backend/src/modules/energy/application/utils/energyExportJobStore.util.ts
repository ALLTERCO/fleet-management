import type {
    ExportJob,
    ExportJobOwner,
    ExportJobStatus,
    ExportProgress
} from '../../public/types/energy.exportJob.types';

export function jobKey(jobId: string): string {
    return `export:job:${jobId}`;
}

export function requestKey(fingerprint: string): string {
    return `export:job:key:${fingerprint}`;
}

// Separate set-once key: the job record is rewritten and could clobber a cancel
export function cancelMarkerKey(jobId: string): string {
    return `export:job:${jobId}:cancelled`;
}

export function sameExportOwner(
    job: ExportJob,
    owner: ExportJobOwner
): boolean {
    return (
        job.userId === owner.userId &&
        job.organizationId === owner.organizationId
    );
}

export function isTerminalStatus(status: ExportJobStatus): boolean {
    return status === 'ready' || status === 'failed' || status === 'cancelled';
}

// A job never moves backwards, so a stage cannot undo a finer row update.
function normalizeProgress(
    progress: ExportProgress,
    previousPercent?: number
): ExportProgress {
    if (typeof progress.percent !== 'number') return progress;
    const bounded = Math.max(0, Math.min(100, progress.percent));
    const percent =
        typeof previousPercent === 'number'
            ? Math.max(bounded, previousPercent)
            : bounded;
    return {...progress, percent};
}

/** Single progress stamp: heartbeats prove liveness and the timestamp never goes backwards */
export function stampedProgress(
    progress: ExportProgress,
    previous?: ExportProgress
): ExportProgress {
    const stamped = normalizeProgress(progress, previous?.percent);
    const now = new Date().toISOString();
    const last = previous?.lastActivityAt;
    return {
        ...stamped,
        lastActivityAt: last !== undefined && last > now ? last : now
    };
}
