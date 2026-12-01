export interface Slot {
    bucket: string;
    key: string;
    label: string;
    unit: string;
    value: number;
}

export interface MeterBucket {
    meterId: number;
    bucket: string;
    byTag: Map<string, number>;
}

export interface AddToSlotParams {
    slots: Map<string, Slot>;
    bucket: string;
    unit: string;
    group: {key: string; label: string};
    value: number;
}
