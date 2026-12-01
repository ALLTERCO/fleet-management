import {type GeographySkipReason, type LocationKind} from '@contracts/location';

import {LOCATION_KIND_FIELD_SCHEMAS} from './location/kindSchemas.utils';

import type {
    EnsuredNode,
    EnsureGeographyResult,
    ExistingNode,
    GeographyLevel
} from '../types/placesDashboardsGeographyAncestorsLocation.types';

export const DEFAULT_GEOGRAPHY_BATCH_SIZE = 50;

const UNIQUE_VIOLATION = '23505';

// A name already taken by another kind is a human's structure, not ours.
export function adopt(
    existing: ExistingNode,
    kind: GeographyLevel
): EnsuredNode | null {
    return existing.kind === kind ? {id: existing.id, created: null} : null;
}

export function isUniqueViolation(err: unknown): boolean {
    return (
        typeof err === 'object' &&
        err !== null &&
        (err as {code?: unknown}).code === UNIQUE_VIOLATION
    );
}

export function text(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

export function hasAddressField(kind: LocationKind): boolean {
    const schema = LOCATION_KIND_FIELD_SCHEMAS[kind] as {
        properties?: Record<string, unknown>;
    };
    return Object.hasOwn(schema.properties ?? {}, 'address');
}

export function skipped(reason: GeographySkipReason): EnsureGeographyResult {
    return {
        outcome: 'skipped',
        reason,
        parentLocationId: null,
        createdAncestors: []
    };
}
