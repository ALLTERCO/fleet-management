export type EmCounterStatus =
    | 'known'
    | 'start_unknown'
    | 'end_unknown'
    | 'edges_unknown'
    | 'break_unbridged';

interface EmCounterReadingPoint {
    ts: Date;
    wh: number;
}

/** The readings inside [from, to] reduced to what the counter energy needs. */
export interface EmCounterSummary {
    device: number;
    channel: number;
    tag: string;
    first: EmCounterReadingPoint;
    last: EmCounterReadingPoint;
    /** Sum of the rises between consecutive readings of the same meter. */
    riseWh: number;
    /** Each counter fall or change of physical meter, as the readings around it. */
    breaks: ReadonlyArray<{from: Date; to: Date}>;
    /** Seconds the meter reported it holds no record for. */
    gapS: number;
    /** Largest stored 15-minute energy of the channel in the period. */
    peakBlockWh: number;
}

export interface EmCounterEnergy {
    device: number;
    channel: number;
    tag: string;
    status: EmCounterStatus;
    /** Counter energy over the period in Wh. Null unless `status` is known. */
    counterWh: number | null;
    /** Energy of counterWh whose side of a prorated cut is assumed, at the edges and breaks. */
    edgeUncertaintyWh: number;
    breaks: number;
    gapS: number;
    peakBlockWh: number;
}
