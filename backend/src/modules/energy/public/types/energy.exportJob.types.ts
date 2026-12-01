// Status record of a background report export job, shared by modules that read or cancel i

import type {
    ReportCoverageInterval,
    ReportMeasuredUsageCost
} from '@contracts/report';

export type ExportJobStatus = 'pending' | 'ready' | 'failed' | 'cancelled';

export interface ExportArtifacts {
    dataCsvGz?: string;
    summaryHtml?: string;
    workbookXlsx?: string;
    documentPdf?: string;
}

export interface ExportManifest extends ExportArtifacts {
    expiresAt: string;
    bytes: number;
    report?: Record<string, unknown>;
}

export interface ExportProgress {
    estimatedRows?: number;
    rowsWritten?: number;
    bytesWritten?: number;
    currentPhase?: string;
    percent?: number;
    /** When the job last did something, so a slow poll differs from stalled work */
    lastActivityAt?: string;
}

export interface ExportJob {
    jobId: string;
    userId: string;
    organizationId: string | null;
    status: ExportJobStatus;
    downloadUrl?: string;
    htmlUrl?: string;
    artifacts?: ExportArtifacts;
    coverage?: ReportCoverageInterval;
    measuredUsageCost?: ReportMeasuredUsageCost;
    manifest?: ExportManifest;
    progress?: ExportProgress;
    bytes?: number;
    expiresAt?: string;
    error?: string;
    /** Stable RPC code of a domain refusal, so clients match on it, not on the text. */
    errorCode?: number;
}

export interface ExportJobOwner {
    jobId: string;
    userId: string;
    organizationId: string | null;
}

/** Who a report file is bound to. */
export interface ExportPrincipal {
    userId: string | undefined;
    organizationId: string | undefined;
}
