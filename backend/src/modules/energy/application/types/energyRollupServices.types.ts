export type CallDb = (method: string, params: unknown) => Promise<unknown>;

/** When record writes make their 15-minute buckets due for the rollup. */
export interface EmRollupTiming {
    closeGraceMs: number;
    lateDebounceMs: number;
}
