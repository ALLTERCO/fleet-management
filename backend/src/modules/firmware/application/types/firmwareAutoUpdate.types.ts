export type FirmwareAutoUpdateChannel = 'stable' | 'beta';

export type FirmwareAutoUpdateStatus =
    | 'queued'
    | 'no_update'
    | 'offline'
    | 'failed'
    | 'skipped';

export interface FirmwareAutoUpdateCandidate {
    shellyID: string;
    tenantId: string;
    channel: FirmwareAutoUpdateChannel;
}

export interface FirmwareAutoUpdateJobGroup {
    tenantId: string;
    channel: FirmwareAutoUpdateChannel;
    shellyIDs: string[];
}

export interface FirmwareAutoUpdateJobRef {
    jobId: string;
    tenantId: string;
    channel: FirmwareAutoUpdateChannel;
    shellyIDs: string[];
}

export interface FirmwareAutoUpdateResult {
    shellyID: string;
    status: FirmwareAutoUpdateStatus;
    channel?: FirmwareAutoUpdateChannel;
    jobId?: string;
    error?: string;
}

export interface FirmwareAutoUpdateRunSummary {
    checked: number;
    queued: number;
    skipped: number;
    failed: number;
    jobs: FirmwareAutoUpdateJobRef[];
    results: FirmwareAutoUpdateResult[];
}
