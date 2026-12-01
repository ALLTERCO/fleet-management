// Read-time reduction of the metric history ring for charts. No new storage:
// a bucket of snapshots becomes one snapshot that keeps each value's peak.

export interface HistoryEntry {
    ts: number;
    metrics: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Peak of two snapshots: numbers take the larger, so a spike survives the
// merge; anything else takes the later value.
function peak(earlier: unknown, later: unknown): unknown {
    if (typeof earlier === 'number' && typeof later === 'number')
        return Math.max(earlier, later);
    if (Array.isArray(earlier) && Array.isArray(later))
        return later.map((value, i) => peak(earlier[i], value));
    if (isRecord(earlier) && isRecord(later)) {
        const out: Record<string, unknown> = {...earlier};
        for (const [key, value] of Object.entries(later))
            out[key] = peak(earlier[key], value);
        return out;
    }
    return later;
}

// Counters are cumulative and can be reset, so a bucket keeps its last ones;
// rates between buckets then cover the whole bucket.
export function mergeEntries(entries: readonly HistoryEntry[]): HistoryEntry {
    const last = entries[entries.length - 1];
    let metrics = entries[0].metrics;
    for (const entry of entries.slice(1))
        metrics = peak(metrics, entry.metrics);
    if (isRecord(metrics) && isRecord(last.metrics))
        metrics = {...metrics, counters: last.metrics.counters};
    return {ts: last.ts, metrics};
}

export function downsampleHistory(
    entries: readonly HistoryEntry[],
    maxPoints: number
): HistoryEntry[] {
    if (entries.length <= maxPoints) return [...entries];
    const size = Math.ceil(entries.length / maxPoints);
    const out: HistoryEntry[] = [];
    for (let i = 0; i < entries.length; i += size)
        out.push(mergeEntries(entries.slice(i, i + size)));
    return out;
}
