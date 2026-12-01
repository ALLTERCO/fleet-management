export interface EmSyncRejectedRow {
    id: number;
    device: number;
    channel: number;
    cursorCreated: number;
    rowCount: number;
    firstTs: number | null;
    lastTs: number | null;
    sqlstate: string | null;
    message: string;
    rejectedAt: string;
    requeuedAt: string | null;
    requeuedBy: string | null;
}
