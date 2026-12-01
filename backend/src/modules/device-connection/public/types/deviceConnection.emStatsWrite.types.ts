// Own shapes for the em_stats write port, so no other module's file is needed

// Column-wise em_stats rows, one array entry per row.
export interface EmStatsWriteBatch {
    p_device: number[];
    p_organization_id?: (string | null)[];
    p_tag: string[];
    p_domain: string[];
    p_phase: string[];
    p_channel: number[];
    p_ts: number[];
    p_val: number[];
    p_period?: Array<number | null>;
    // Which writer produced this batch: 'live' (15s status) or 'em_sync'.
    p_source?: string;
}

// Runs a stored procedure; the em_stats append calls it once per batch.
type EmStatsWriteCallDb = (method: string, params: unknown) => Promise<unknown>;

export interface EmStatsAppendOptions {
    callDb: EmStatsWriteCallDb;
}

// One (component, field, value) reading offered to the live debug capture.
export interface EmLiveDebugValue {
    deviceId: number;
    componentKey: string;
    fieldName: string;
    value: number;
    ts: number;
}
