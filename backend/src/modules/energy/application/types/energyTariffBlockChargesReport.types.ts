import type {TariffBlockSpec} from '@contracts/tariff';

/** One interval bucket's consumption, in the tariff's billed unit. */
export interface BlockBucketUsage {
    /** Start of the interval bucket. */
    at: Date;
    /** The bucket as the row carried it. */
    bucket: Date | string;
    units: number;
}

/** The slice of a 15-minute cost row block accumulation needs. */
export interface BlockUsageRow {
    bucket: Date | string;
    consumptionUnits: number;
}

export interface BlockPriceIndexRequest {
    blocks: TariffBlockSpec;
    timezone: string;
    billingDay: number;
    /** Include buckets back to period start, or blocks restart at zero and undercharge */
    buckets: readonly BlockBucketUsage[];
}
