export type MeasurementField = {
    name: string;
    phase?: string;
    ref: string;
};

export type EmDataBlock = {
    period: number | string;
    ts: number;
    values: number[][];
};
