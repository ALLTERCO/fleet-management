import {type LocationBreadcrumbEntry} from '@contracts/location';

// A breadcrumb runs root first, so cutting the head hides what is above.
export function truncateToAccessible(
    items: readonly LocationBreadcrumbEntry[],
    accessible: number[] | null
): LocationBreadcrumbEntry[] {
    if (accessible === null) return [...items];
    const allowed = new Set(accessible);
    const start = items.findIndex((entry) => allowed.has(entry.id));
    return start === -1 ? [] : items.slice(start);
}
