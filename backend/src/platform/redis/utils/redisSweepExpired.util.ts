/** Drops the entries of a map whose `expiresAt` has passed. */
export function sweepExpiredMap<T extends {expiresAt: number}>(
    store: Map<string, T>,
    now = Date.now()
): void {
    for (const [key, value] of store) {
        if (value.expiresAt <= now) store.delete(key);
    }
}
