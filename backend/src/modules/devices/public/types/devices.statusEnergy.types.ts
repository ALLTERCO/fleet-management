// Shape devices' status energy port speaks, restated structurally from
// energy so devices never imports that module.

/** One em_stats row a virtual counter or metric reading becomes. */
export interface DevicesStatusEmStatsRow {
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
