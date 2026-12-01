import type {LocalDay} from './energyCostDay.types';
import type {Energy15minByChannelRow} from './energyRepository.types';

export interface Watermark {
    stored_from: Date | null;
    threshold: Date | null;
    complete_to: Date | null;
    version: string;
    log_rows: string;
}

export interface Rebuild<R> {
    from: number;
    to: number;
    rows: R[];
}

/** A stored identity that does not price its channel any more; only its days are rebuilt */
export interface StaleChannel {
    device: number;
    channel: number;
    identity: string;
}

export interface LogPair {
    ids: string[];
    device: number;
    day: string;
}

export interface JobDevice {
    device: number;
    organization_id: string;
    external_id: string;
}

export interface JobInput {
    mark: Watermark;
    horizonFrom: number;
    from: number;
    target: number;
    devices: JobDevice[];
    newRows: Energy15minByChannelRow[];
    logs: LogPair[];
    /** Rows around each run of adjacent logged UTC days [from, to), read once per run. */
    rebuilds: Rebuild<Energy15minByChannelRow>[];
    priceLogIds: string[];
    identities: Array<{device: number; channel: number; identity: Buffer}>;
}

export interface SliceMeta {
    device: number;
    channel: number;
    day: LocalDay;
    zone: string;
    firstBucket: number;
}

export interface BucketRow {
    device: number;
    channel: number;
    bucket: Date | string;
}

/** What a stored row is keyed and priced under: its zone, identity and tariffs. */
export interface RowKey {
    zone: string;
    identity: Buffer;
    importTariffId: number | null;
    exportTariffId: number | null;
}
