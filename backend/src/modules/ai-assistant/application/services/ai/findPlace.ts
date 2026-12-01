import {rank, rowsOf, SOURCES} from '../../utils/aiAssistantFindPlace.util';

import type {
    Executor,
    FindPlaceResult,
    PlaceMatch
} from '../../types/aiAssistantFindPlace.types';

export async function findPlace(
    input: {query?: unknown},
    execute: Executor
): Promise<FindPlaceResult> {
    const query = String(input?.query ?? '').trim();
    if (!query) {
        return {
            matches: [],
            hint: 'Name the place to look for, e.g. "kitchen" or "Store 12".'
        };
    }

    const found: {match: PlaceMatch; score: number}[] = [];
    for (const source of SOURCES) {
        let rows: Record<string, unknown>[];
        try {
            rows = rowsOf(await execute(source.method, {query, limit: 50}));
        } catch {
            // A failed lookup must not lose the others; a device-scoped key can still find locations
            continue;
        }
        for (const row of rows) {
            const name = String(row.name ?? '');
            const id = Number(row.id);
            const score = rank(name, query);
            if (score === null || !Number.isInteger(id)) continue;
            found.push({
                score,
                match: {
                    kind: source.kind,
                    id,
                    name,
                    scope: {[source.scopeKey]: id}
                }
            });
        }
    }

    if (found.length === 0) {
        return {
            matches: [],
            hint: `Nothing is called "${query}". Try list_namespaces for the areas, or a shorter name — places are locations, groups or tags.`
        };
    }

    found.sort(
        (a, b) => a.score - b.score || a.match.name.localeCompare(b.match.name)
    );
    const best = found[0].score;
    const matches = found.filter((f) => f.score === best).map((f) => f.match);

    // Fill in a location's direct devices: the half an action needs, saving a lookup
    for (const match of matches) {
        if (match.kind !== 'location') continue;
        try {
            const devices = rowsOf(
                await execute('device.List', {
                    filters: {locationId: match.id},
                    limit: 500
                })
            );
            match.devices = devices
                // The filter is applied server-side, but a permissive filter
                // implementation could return more; keep only this location's.
                .filter(
                    (d) =>
                        d.locationId === undefined ||
                        Number(d.locationId) === match.id
                )
                .map((d) => ({
                    externalId: String(d.externalId ?? d.shellyID ?? ''),
                    name: d.name === undefined ? undefined : String(d.name)
                }))
                .filter((d) => d.externalId);
        } catch {
            // Same reasoning: the scope is still useful without the devices.
        }
    }

    return matches.length > 1 ? {matches, ambiguous: true} : {matches};
}
