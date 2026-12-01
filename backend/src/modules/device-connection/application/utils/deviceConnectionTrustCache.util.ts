export function indexLookupKey(
    index: Map<string, Set<string>>,
    id: string,
    key: string
): void {
    const set = index.get(id) ?? new Set<string>();
    set.add(key);
    index.set(id, set);
}
