/** Resolve a place name (location, group or tag) to an energy scope plus its devices */

export type PlaceKind = 'location' | 'group' | 'tag';

interface PlaceDevice {
    externalId: string;
    name?: string;
}

export interface PlaceMatch {
    kind: PlaceKind;
    id: number;
    name: string;
    /** Exactly what energy.Query wants: one of locationId / groupId / tagId. */
    scope: Record<string, number>;
    /** Only populated for a location, where device membership is direct. */
    devices?: PlaceDevice[];
}

export interface FindPlaceResult {
    matches: PlaceMatch[];
    /** More than one equally good match. Guessing is how the wrong room goes dark. */
    ambiguous?: boolean;
    /** Present only when nothing matched: why, and what to try. */
    hint?: string;
}

export type Executor = (
    method: string,
    params: Record<string, unknown>
) => Promise<unknown>;
