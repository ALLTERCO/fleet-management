export function reserved(
    table: Map<string, number>,
    key: string | null
): number {
    if (!key) return 0;
    return table.get(key) ?? 0;
}

export function bumpReservation(
    table: Map<string, number>,
    key: string,
    delta: 1 | -1
): void {
    const next = (table.get(key) ?? 0) + delta;
    if (next <= 0) table.delete(key);
    else table.set(key, next);
}
