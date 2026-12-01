export interface EmStatsRow {
    deviceId: number;
    organizationId?: string;
    tag: string;
    domain: string;
    phase: string;
    channel: number;
    ts: number;
    value: number;
    // True when value is an increase since the previous reading.
    isDelta: boolean;
}

export interface EmStatsBatch {
    p_device: number[];
    p_organization_id?: (string | null)[];
    p_tag: string[];
    p_domain: string[];
    p_phase: string[];
    p_channel: number[];
    p_ts: number[];
    p_val: number[];
    p_period?: Array<number | null>;
    // Which writer produced the batch: 'live' (15s status) or 'em_sync'; defaults to 'live'
    p_source?: string;
}
