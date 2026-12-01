// Pulls numeric ids for one ref kind out of a batch, dedup + skip nulls.
export function collectRefIds<
    K extends 'deviceId' | 'groupId' | 'locationId' | 'tagId' | 'actionId'
>(items: ReadonlyArray<{[P in K]?: number | null}>, key: K): readonly number[] {
    const seen = new Set<number>();
    for (const item of items) {
        const id = item[key];
        if (typeof id === 'number') seen.add(id);
    }
    return [...seen];
}
