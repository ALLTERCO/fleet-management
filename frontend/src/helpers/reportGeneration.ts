// One front door for generating report files. Report.Generate runs the report
// in the background and returns a jobId; this starts it and waits for the
// Report.Progress / Report.Ready push, then returns the owner-bound file
// reference (plus the optional HTML twin for energy reports).

import {readDevModeToken} from '@/helpers/devModeToken';
import {
    getConnectionSnapshot,
    onConnectionChange,
    onReportEvent,
    onResyncRequired
} from '@/tools/websocket';
import {REPORT_EVENT} from '@/tools/wsEvents';

import type {
    ReportCoverageInterval,
    ReportMeasuredUsageCost
} from '@api/report';

interface RpcClient {
    sendRPC<T>(target: string, method: string, params: unknown): Promise<T>;
}

interface ReportJob {
    jobId: string;
}

// Live progress snapshot. Report.Progress sends this over WS; Report.GetReport
// returns the same durable shape for the reconnect fallback.
export interface ReportProgress {
    jobId?: string;
    phase?: string;
    estimatedRows?: number;
    rowsWritten?: number;
    bytesWritten?: number;
    currentPhase?: string;
    percent?: number;
    lastActivityAt?: string;
}

interface ReportStatus {
    status: 'pending' | 'ready' | 'failed' | 'cancelled';
    downloadUrl: string | null;
    htmlUrl: string | null;
    progress: ReportProgress | null;
    coverage: ReportCoverageInterval | null;
    measuredUsageCost: ReportMeasuredUsageCost | null;
    error: string | null;
    errorCode?: number | null;
}

export interface ReportFileRef {
    file: string;
    name: string;
    htmlFile?: string;
    coverage?: ReportCoverageInterval;
    measuredUsageCost?: ReportMeasuredUsageCost;
}

// Thrown when a job ends in `cancelled` — a user action, not a failure, so
// callers can skip the error toast.
export class ReportCancelledError extends Error {
    constructor() {
        super('Report cancelled');
        this.name = 'ReportCancelledError';
    }
}

// A job that ended `failed`; `code` is the stable RPC code of a domain refusal (for example NoRecordedData).
export class ReportFailedError extends Error {
    constructor(
        message: string,
        readonly code?: number
    ) {
        super(message);
        this.name = 'ReportFailedError';
    }
}

export class ReportPollAbortedError extends Error {
    constructor() {
        super('Report polling aborted');
        this.name = 'ReportPollAbortedError';
    }
}

export interface GenerateOptions {
    /** Receives the jobId as soon as the job is created (wire up Cancel). */
    onStart?: (jobId: string) => void;
    /** Called with each progress snapshot (push or recovery read). */
    onProgress?: (progress: ReportProgress) => void;
    /** Stops waiting when the owner no longer wants the result. */
    signal?: AbortSignal;
}

// Each report read may run FM_EXPORT_STATEMENT_TIMEOUT_MS (15m default); a job silent
// longer than this has a dead worker, so the wait gives up and cancels it.
const WAIT_DEADLINE_MS = 20 * 60 * 1000;

const PHASE_LABELS: Record<string, string> = {
    started: 'Starting…',
    checking_data: 'Checking data…',
    reading_energy: 'Reading energy…',
    data_fetched: 'Data fetched…',
    computing: 'Aggregating data…',
    writing: 'Writing report…',
    streaming: 'Streaming rows…',
    ready: 'Finalising…',
    done: 'Finalising…',
    failed: 'Failed'
};

// Prefer the engine's currentPhase; fall back to the event's phase nudge.
export function reportPhaseLabel(p: ReportProgress | undefined): string {
    const key = p?.currentPhase ?? p?.phase;
    return key ? (PHASE_LABELS[key] ?? key) : '';
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new ReportPollAbortedError();
}

function fileFromUrl(url: string): string {
    return url.split('/').pop() ?? url;
}

function toFileRef(job: ReportStatus, name: string): ReportFileRef {
    return {
        file: job.downloadUrl ? fileFromUrl(job.downloadUrl) : '',
        name,
        htmlFile: job.htmlUrl ? fileFromUrl(job.htmlUrl) : undefined,
        coverage: job.coverage ?? undefined,
        measuredUsageCost: job.measuredUsageCost ?? undefined
    };
}

export function partialCoverageMessage(
    coverage: ReportCoverageInterval | undefined
): string | null {
    if (coverage?.status !== 'partial') return null;
    return (
        `Partial report: requested ${coverage.requestedFrom} to ${coverage.requestedTo}; ` +
        `measured ${coverage.coveredFrom} to ${coverage.coveredTo}. ` +
        'The artifact includes measured usage and usage cost only; full-period charges and comparisons are withheld.'
    );
}

// Waits on the WS push. Report.GetReport is read only to recover: once at the
// start (the job may already be done), after a reconnect, after a stream gap,
// and on Report.Ready, whose payload has no coverage.
export function waitUntilReady(
    ws: RpcClient,
    jobId: string,
    name: string,
    onProgress?: (progress: ReportProgress) => void,
    signal?: AbortSignal
): Promise<ReportFileRef> {
    return new Promise((resolve, reject) => {
        const cleanups: Array<() => void> = [];
        let settled = false;
        const finish = (settle: () => void) => {
            if (settled) return;
            settled = true;
            for (const cleanup of cleanups) cleanup();
            settle();
        };
        // Settles on a finished record; resolves the read to the record either way.
        const read = () =>
            ws.sendRPC<ReportStatus>('FLEET_MANAGER', 'report.getreport', {
                jobId
            }).then((job) => {
                if (!settled) {
                    if (job.progress) onProgress?.({...job.progress, jobId});
                    if (job.status === 'ready') {
                        finish(() => resolve(toFileRef(job, name)));
                    } else if (job.status === 'cancelled') {
                        finish(() => reject(new ReportCancelledError()));
                    } else if (job.status === 'failed') {
                        const error = job.error ?? 'Report generation failed';
                        finish(() =>
                            reject(
                                new ReportFailedError(
                                    error,
                                    job.errorCode ?? undefined
                                )
                            )
                        );
                    }
                }
                return job;
            });
        // The job keeps running; the next Ready, reconnect or the deadline reads again.
        const check = () => void read().catch(() => {});
        const abort = () => finish(() => reject(new ReportPollAbortedError()));
        if (signal?.aborted) return abort();
        signal?.addEventListener('abort', abort, {once: true});
        cleanups.push(() => signal?.removeEventListener('abort', abort));
        const giveUp = () => {
            void ws
                .sendRPC('FLEET_MANAGER', 'report.cancel', {jobId})
                .catch(() => {});
            finish(() =>
                reject(
                    new Error(
                        'Report timed out — try a shorter range or coarser bucket'
                    )
                )
            );
        };
        // Silence alone is not death: a job still in the queue, or active lately, gets more time.
        const onSilence = () =>
            read().then(
                (job) => {
                    if (settled) return;
                    const last = Date.parse(job.progress?.lastActivityAt ?? '');
                    const alive =
                        job.progress?.currentPhase === 'queued' ||
                        Date.now() - last < WAIT_DEADLINE_MS;
                    if (alive) deadline = setTimeout(onSilence, WAIT_DEADLINE_MS);
                    else giveUp();
                },
                () => {
                    if (!settled) deadline = setTimeout(onSilence, WAIT_DEADLINE_MS);
                }
            );
        // Silence, not total time: every progress event restarts it, so a long or queued job is not cut off.
        let deadline = setTimeout(onSilence, WAIT_DEADLINE_MS);
        cleanups.push(() => clearTimeout(deadline));
        cleanups.push(
            onReportEvent((event) => {
                const params = event.params as ReportProgress;
                if (params.jobId !== jobId) return;
                if (event.method === REPORT_EVENT.PROGRESS) {
                    clearTimeout(deadline);
                    deadline = setTimeout(onSilence, WAIT_DEADLINE_MS);
                    onProgress?.(params);
                }
                else if (event.method === REPORT_EVENT.READY) check();
            })
        );
        cleanups.push(onResyncRequired(check));
        let online = getConnectionSnapshot().connected;
        cleanups.push(
            onConnectionChange(() => {
                const now = getConnectionSnapshot().connected;
                if (now && !online) check();
                online = now;
            })
        );
        check();
    });
}

export async function generateReportFile(
    ws: RpcClient,
    params: Record<string, unknown>,
    name: string,
    opts?: GenerateOptions
): Promise<ReportFileRef> {
    throwIfAborted(opts?.signal);
    const {jobId} = await ws.sendRPC<ReportJob>(
        'FLEET_MANAGER',
        'report.generate',
        params
    );
    throwIfAborted(opts?.signal);
    opts?.onStart?.(jobId);
    return waitUntilReady(ws, jobId, name, opts?.onProgress, opts?.signal);
}

// Cancel a running job. A queued job ends without a Report.Ready push, so the
// caller stops its own wait after this resolves.
export async function cancelReport(
    ws: RpcClient,
    jobId: string
): Promise<void> {
    await ws.sendRPC('FLEET_MANAGER', 'report.cancel', {jobId});
}

// Download a finished artifact with the user's auth token. HTML picks the
// HTML twin when the engine wrote one.
export async function downloadReport(
    ref: ReportFileRef,
    format: string
): Promise<void> {
    const file = format === 'html' && ref.htmlFile ? ref.htmlFile : ref.file;
    if (!file) throw new Error('Report generated but no file returned');
    const extension = ['html', 'xlsx', 'pdf'].includes(format) ? format : 'csv';
    // Dev mode token: localStorage (cross-tab). Zitadel access_token:
    // sessionStorage (tab-scoped, post-XSS migration).
    const token =
        readDevModeToken() ?? sessionStorage.getItem('access_token') ?? '';
    const res = await fetch(`/api/reports/download/${file}`, {
        credentials: 'include',
        headers: token ? {Authorization: `Bearer ${token}`} : {}
    });
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `${ref.name}.${extension}`;
    link.click();
    URL.revokeObjectURL(url);
}
