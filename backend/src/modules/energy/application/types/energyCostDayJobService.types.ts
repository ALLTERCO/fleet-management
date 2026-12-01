import type {
    LivePriceReader,
    TariffReader
} from '../../public/types/energy.reportTariffPoints.types';

export type CostDayDbCall = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows?: unknown[]} | undefined>;

export type SnapshotQuery = <T>(
    sql: string,
    params?: readonly unknown[]
) => Promise<T[]>;

export interface CostDayJobDeps {
    callDb: CostDayDbCall;
    /** Runs the reads in one transaction; the first statement sets its isolation. */
    transaction: <T>(work: (query: SnapshotQuery) => Promise<T>) => Promise<T>;
    organizationZone: (organizationId: string) => Promise<string>;
    horizonDays: number;
    tariffRepo?: TariffReader;
    liveRepo?: LivePriceReader;
}

export interface CostDaySlice {
    mode: 'add' | 'replace';
    device: number;
    channel: number;
    day_start: string;
    day_end: string;
    zone: string;
    state: 0 | 1;
    import_tariff_id: number | null;
    export_tariff_id: number | null;
    identity: string;
    first_bucket: string;
    bucket_rows: number;
    returned_rows: number;
    consumption: string;
    returned: string;
    cost: string;
    day_cost: string;
    night_cost: string;
    export_credit: string;
}
