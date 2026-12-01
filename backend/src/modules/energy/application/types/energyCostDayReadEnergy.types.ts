import type {PricingGroup} from './energyPricingFold.types';

export interface StoredSum {
    key: string;
    device: number;
    channel: number;
    zone: string;
    identity: Buffer;
    group: Omit<
        PricingGroup,
        'importTariff' | 'importSource' | 'exportTariff' | 'exportSource'
    >;
    firstBucket: Date;
}

export interface StoreRead {
    storedFrom: number | null;
    completeTo: number | null;
    liveDevices: Set<number>;
    liveChannels: Set<string>;
    zones: Set<string>;
    mixed: boolean;
    sums: StoredSum[];
}

export type Settled<T> = {ok: true; value: T} | {ok: false; error: unknown};
