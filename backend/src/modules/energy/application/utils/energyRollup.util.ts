export function nonnegativeNumber(value: unknown): number | undefined {
    if (
        typeof value !== 'number' &&
        (typeof value !== 'string' || value.trim() === '')
    ) {
        return undefined;
    }
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export function rowCount(row: unknown, field: string): number | undefined {
    const value =
        row && typeof row === 'object' && field in row
            ? (row as Record<string, unknown>)[field]
            : undefined;
    const count = nonnegativeNumber(value);
    return count !== undefined && Number.isSafeInteger(count)
        ? count
        : undefined;
}
