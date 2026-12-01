// Nearest-rank percentile over an unsorted array.
export function percentile(values: readonly number[], q: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.max(
        0,
        Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)
    );
    return sorted[idx];
}
