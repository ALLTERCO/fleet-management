export type CostDayReadMode = 'off' | 'shadow' | 'on';

export interface CostDayStoreRow {
    kind: 'bounds' | 'live_device' | 'live_channel' | 'zone' | 'mixed' | 'sum';
    device: number | null;
    channel: number | null;
    zone: string | null;
    identity: Buffer | null;
    import_tariff_id: number | null;
    export_tariff_id: number | null;
    bucket_rows: string | null;
    returned_rows: string | null;
    consumption: string | null;
    returned: string | null;
    cost: string | null;
    day_cost: string | null;
    night_cost: string | null;
    export_credit: string | null;
    first_bucket: Date | null;
    stored_from: Date | null;
    complete_to: Date | null;
}

export interface CostDayReadDeps {
    mode: CostDayReadMode;
    readStore: (
        internalIds: readonly number[],
        from: Date,
        to: Date
    ) => Promise<CostDayStoreRow[]>;
    organizationZone: (organizationId: string) => Promise<string>;
}
