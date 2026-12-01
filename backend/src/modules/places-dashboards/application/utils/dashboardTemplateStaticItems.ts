// Pure seed.staticItems normalization, unit-testable without the DB-touching scope chain

import type {SeededItem} from '../types/placesDashboardsStaticItems.types';

function seedField(seed: unknown, key: string): unknown {
    return typeof seed === 'object' && seed !== null
        ? (seed as Record<string, unknown>)[key]
        : undefined;
}

export function normalizeStaticItems(seed: unknown): SeededItem[] {
    const staticItems = seedField(seed, 'staticItems');
    const raw = Array.isArray(staticItems) ? (staticItems as SeededItem[]) : [];
    const out: SeededItem[] = [];
    let order = 0;
    for (const it of raw) {
        out.push({
            ...it,
            order: typeof it.order === 'number' ? it.order : order++,
            size: it.size ?? '1x1',
            mobileLayout: it.mobileLayout ?? null
        });
        order = Math.max(order, (it.order ?? -1) + 1);
    }
    return out;
}

export function getDetectsEntityTypes(seed: unknown): string[] {
    const types = seedField(seed, 'detectsEntityTypes');
    return Array.isArray(types) ? (types as string[]) : [];
}
