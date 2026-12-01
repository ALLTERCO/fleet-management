import type {BackfillGeoSummary} from '@contracts/location';
import type {PendingLocation} from '../types/placesDashboardsGeoBackfill.types';

export const DEFAULT_BATCH_SIZE = 20;
export const STRONG_MATCH_THRESHOLD = 0.7;

export function composeQuery(row: PendingLocation): string | null {
    const parts = [row.city, row.region, row.country_code]
        .map((p) => (typeof p === 'string' ? p.trim() : ''))
        .filter((p) => p.length > 0);
    if (parts.length === 0) return null;
    return parts.join(', ');
}

export function emptySummary(remaining: number): BackfillGeoSummary {
    return {
        processed: 0,
        updated: 0,
        skipped: 0,
        unresolved: 0,
        remaining,
        errors: []
    };
}

export function recordUnresolved(
    summary: BackfillGeoSummary,
    locationId: number,
    reason: string
): void {
    summary.unresolved += 1;
    if (summary.errors.length < 5) {
        summary.errors.push({locationId, reason});
    }
}

const sharedSelectColumns = `
    l.id,
    l.name,
    (l.address->>'countryCode') AS country_code,
    (l.address->>'region')      AS region,
    (l.address->>'city')        AS city
`;

export const pendingSqlOnlyMissing = `
    SELECT ${sharedSelectColumns}
      FROM organization.locations l
     WHERE l.organization_id = $1
       AND l.geo IS NULL
       AND l.address IS NOT NULL
     ORDER BY l.id
     LIMIT $2
`;

export const pendingSqlForceAll = `
    SELECT ${sharedSelectColumns}
      FROM organization.locations l
     WHERE l.organization_id = $1
       AND l.address IS NOT NULL
     ORDER BY l.id
     LIMIT $2
`;

export const countSqlOnlyMissing = `
    SELECT count(*)::text AS count
      FROM organization.locations
     WHERE organization_id = $1
       AND geo IS NULL
       AND address IS NOT NULL
`;

export const countSqlForceAll = `
    SELECT count(*)::text AS count
      FROM organization.locations
     WHERE organization_id = $1
       AND address IS NOT NULL
`;
