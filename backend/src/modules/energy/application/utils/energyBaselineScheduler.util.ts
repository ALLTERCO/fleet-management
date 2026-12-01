export function insideRunWindow(
    localHour: number,
    fromHour: number,
    toHour: number
): boolean {
    return localHour >= fromHour && localHour < toHour;
}

export function isDue(
    lastComputedAtMs: number | null,
    nowMs: number,
    minIntervalMs: number
): boolean {
    return (
        lastComputedAtMs === null || nowMs - lastComputedAtMs >= minIntervalMs
    );
}

export function batches<T>(items: readonly T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        out.push(items.slice(i, i + size));
    }
    return out;
}
