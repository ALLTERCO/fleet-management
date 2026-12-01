export interface EmSyncRecordEntries {
    keyset: {id: string; value: string};
    entries: Array<Record<string, string>>;
}

export interface WireRecord {
    d: number;
    o?: string;
    c: number;
    ph?: string[];
    ts: number;
    p: number;
    v: unknown[];
    // Fence as [id, epoch, lease], kept short: it rides on every record.
    x?: [string, number | null, string];
}
