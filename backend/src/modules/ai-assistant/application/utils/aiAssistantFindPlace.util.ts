import type {PlaceKind} from '../types/aiAssistantFindPlace.types';

export const SOURCES: {kind: PlaceKind; method: string; scopeKey: string}[] = [
    {kind: 'location', method: 'location.List', scopeKey: 'locationId'},
    {kind: 'group', method: 'group.List', scopeKey: 'groupId'},
    {kind: 'tag', method: 'tag.List', scopeKey: 'tagId'}
];

export function rowsOf(value: unknown): Record<string, unknown>[] {
    if (Array.isArray(value)) return value as Record<string, unknown>[];
    const items = (value as {items?: unknown})?.items;
    return Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
}

/** Exact, then prefix, then contains, so 'Kitchen' beats 'Kitchen Store' */
export function rank(name: string, query: string): number | null {
    const a = name.trim().toLowerCase();
    const b = query.trim().toLowerCase();
    if (!a) return null;
    if (a === b) return 0;
    if (a.startsWith(b)) return 1;
    if (a.includes(b)) return 2;
    return null;
}
