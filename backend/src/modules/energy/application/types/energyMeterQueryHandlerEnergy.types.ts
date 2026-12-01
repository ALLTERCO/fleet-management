import type {EnergyBucket, EnergyIncompleteRange} from '@contracts/energy';

export interface ResponseMeta {
    from: Date;
    to: Date;
    bucket: EnergyBucket;
    executionMs: number;
    incompleteRanges: EnergyIncompleteRange[];
    trackedMeters: ReadonlySet<number>;
}
