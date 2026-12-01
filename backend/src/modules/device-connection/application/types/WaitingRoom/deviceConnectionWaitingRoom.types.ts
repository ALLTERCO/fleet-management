import type * as postgres from '@platform/database/PostgresProvider';
import type {AdmissionIntent} from './types';

// Reserve peeks; finalize consumes — split so approve can run between.
export interface AutoAdmitSeam {
    reserve: (shellyID: string) => Promise<AdmissionIntent | null>;
    finalize: (shellyID: string, organizationId: string) => Promise<boolean>;
}

// Test-only override; caller MUST call the single-use restore handle or a leak throws
export type RestoreSeam = () => void;

export type AdmissionResult =
    | {status: 'queued'}
    | {status: 'approved'}
    | {status: 'denied'}
    | {status: 'rate_limited'; retryAfterMs: number};

export interface ClaimApproveResult {
    success: string[];
    error: string[];
    records: postgres.get_resp_t[];
}

interface AcceptChunkProgress {
    accepted: number;
    failed: string[];
}

// Called after each batch; return false to stop (cancellation).
export type AcceptChunkHook = (
    progress: AcceptChunkProgress
) => Promise<boolean>;
