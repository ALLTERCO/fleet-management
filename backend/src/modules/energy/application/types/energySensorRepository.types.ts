export type SensorDbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows: unknown[]} | null | undefined>;

export interface SensorEventsRow {
    ts: string;
    device_id: number;
    source: string;
    kind: string;
    channel: number | null;
    state: number;
    observation?: 'live' | 'reconnect';
}

export interface SensorNumericRow {
    bucket: string;
    device_id: number;
    source: string;
    channel: number | null;
    sample_count: number | string;
    // NUMERIC columns arrive as string from the pg driver — the handler coerces.
    avg_value: number | string | null;
    min_value: number | string | null;
    max_value: number | string | null;
}
