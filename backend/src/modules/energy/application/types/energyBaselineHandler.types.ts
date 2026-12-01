export interface BaselineRow {
    hour_of_week: number;
    bin_scheme: 'day_type_hour' | 'hour_of_week';
    p25_val: number | null;
    median_val: number | null;
    p75_val: number | null;
    sample_count: number;
    weeks_observed: number;
    ready: boolean;
    first_seen_day: string | null;
    window_from_day: string | null;
    excluded_days: number;
    timezone: string | null;
    computed_at: string | null;
}

export interface BaselineTempRow extends BaselineRow {
    temp_band: 'cool' | 'mid' | 'warm';
    band_min_val: number;
    band_max_val: number;
    temp_device: number;
    temp_source: string;
}

export interface BaselineChangeRow {
    state: 'warning' | 'alarm';
    direction: 'up' | 'down';
    changed_on: string;
    detected_at: string;
}

interface BaselineQuery {
    organizationId: string;
    deviceId: number;
    channel: number;
    tag: string;
    minWeeks: number;
}

export type BaselineFetcher = (input: BaselineQuery) => Promise<BaselineRow[]>;

export type BaselineTempFetcher = (
    input: BaselineQuery
) => Promise<BaselineTempRow[]>;

export type BaselineChangeFetcher = (
    input: Omit<BaselineQuery, 'minWeeks'>
) => Promise<BaselineChangeRow | null>;

export interface BaselineDeps {
    fetch: BaselineFetcher;
    fetchTemp: BaselineTempFetcher;
    fetchChange: BaselineChangeFetcher;
    lookup: (shellyID: string) => {id: number; shellyID: string} | undefined;
}
