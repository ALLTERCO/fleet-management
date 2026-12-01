import {type EnergyBucket} from '@contracts/energy';

import type {BoundedIncompleteRanges} from '../../public/types/energy.reportCompleteness.types';

export interface PageMeta {
    limit: number;
    offset: number;
    has_more: boolean;
    from: Date;
    to: Date;
    bucket: EnergyBucket;
    executionMs: number;
    // Exact when the full set was materialized; omit for DB-paged reads (lower bound)
    total?: number;
    gaps: BoundedIncompleteRanges;
}

export interface SourceGeneration {
    /** The custom device whose rows this generation feeds. */
    owner: number;
    device: number;
    externalId: string;
    channel: number;
    fromMs: number;
    toMs: number;
}

export interface GapScope {
    internalIds: readonly number[];
    idMap: Readonly<Record<number, string>>;
}

/** Which channels have tracked gaps, and which row devices hold any untracked data. */
export interface GapTracking {
    channels: ReadonlySet<string>;
    devices: readonly number[];
    untracked: ReadonlySet<number>;
}
