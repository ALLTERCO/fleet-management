export type Record_ = Record<string, unknown>;

/** Node types of subflows read from the global graph, by subflow id. */
export type ResolvedSubflows = ReadonlyMap<string, readonly string[]>;

export interface GraphAssessment {
    /** May a remembered yes cover this graph? */
    rememberable: boolean;
    /** Node types not on the allow-list, sorted. */
    unlistedTypes: string[];
    /** Subflows that could not be read or are nested too deep. */
    unresolvedSubflows: string[];
}

export type Read = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;
