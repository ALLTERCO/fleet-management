// Counter energy of an EM channel over a period (decision em-billing-counter-total, rules 2 and 7).

export interface EmCounterSpan {
    from: Date;
    to: Date;
}

/** Stored energy of a span; `uncertaintyWh` is the energy on the smaller side of each prorated cut, the most proration can misplace. */
export interface EmSpanEnergy {
    wh: number;
    uncertaintyWh: number;
}

export type DbCaller = (
    method: string,
    params: Record<string, unknown>
) => Promise<{rows: unknown[]} | null | undefined>;

export interface CounterSummaryRow {
    device: number;
    channel: number;
    tag: string;
    first_ts: Date | string | null;
    first_wh: number | null;
    last_ts: Date | string | null;
    last_wh: number | null;
    rise_wh: number | null;
    break_from: ReadonlyArray<Date | string>;
    break_to: ReadonlyArray<Date | string>;
    gap_s: number | null;
    peak_block_wh: number | null;
}
