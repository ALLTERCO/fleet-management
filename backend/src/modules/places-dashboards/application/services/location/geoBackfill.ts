import {Injectable} from '@nestjs/common';
import {queryRows} from '@platform/database/PostgresProvider';

import {
    composeQuery,
    countSqlForceAll,
    countSqlOnlyMissing,
    emptySummary,
    pendingSqlForceAll,
    pendingSqlOnlyMissing,
    recordUnresolved,
    STRONG_MATCH_THRESHOLD
} from '../../utils/placesDashboardsGeoBackfill.util';
import {PlaceSearch} from '../geocoding/placeSearch';

import type {BackfillGeoSummary} from '@contracts/location';
import type {
    BackfillRequest,
    PendingLocation
} from '../../types/placesDashboardsGeoBackfill.types';

/** The geo backfill the location component runs. */
interface GeoBackfilling {
    backfillGeoBatch(req: BackfillRequest): Promise<BackfillGeoSummary>;
}

/** Resolves coordinates for an organization's addressed locations that have none, one batch at a time. */
@Injectable()
export class GeoBackfill implements GeoBackfilling {
    public constructor(private readonly placeSearch: PlaceSearch) {}

    public async backfillGeoBatch(
        req: BackfillRequest
    ): Promise<BackfillGeoSummary> {
        const pending = await this.loadPending(req);
        const summary = emptySummary(0);
        for (const row of pending) {
            await this.processOne(row, summary);
        }
        // Recount after the work: pre-count minus updates lies if concurrent backfills interleave
        summary.remaining = await this.countPending(req);
        return summary;
    }

    private async processOne(
        row: PendingLocation,
        summary: BackfillGeoSummary
    ): Promise<void> {
        summary.processed += 1;
        const query = composeQuery(row);
        if (query === null) {
            recordUnresolved(summary, row.id, 'no address fields to resolve');
            return;
        }
        const top = await this.topCandidate(query, row.country_code);
        if (top === null) {
            recordUnresolved(summary, row.id, 'no candidate');
            return;
        }
        if (top.score < STRONG_MATCH_THRESHOLD) {
            recordUnresolved(
                summary,
                row.id,
                `weak match (score=${top.score.toFixed(2)})`
            );
            return;
        }
        await this.writeResolvedGeo(row.id, top);
        summary.updated += 1;
    }

    private async topCandidate(query: string, biasCountryCode: string | null) {
        const result = await this.placeSearch.searchPlaces({
            query,
            biasCountryCode,
            limit: 1
        });
        return result.candidates[0] ?? null;
    }

    private async loadPending(
        req: BackfillRequest
    ): Promise<PendingLocation[]> {
        const sql = req.forceRefresh
            ? pendingSqlForceAll
            : pendingSqlOnlyMissing;
        return queryRows<PendingLocation>(sql, [
            req.organizationId,
            req.batchSize
        ]);
    }

    private async countPending(req: BackfillRequest): Promise<number> {
        const sql = req.forceRefresh ? countSqlForceAll : countSqlOnlyMissing;
        const rows = await queryRows<{count: string}>(sql, [
            req.organizationId
        ]);
        return Number(rows[0]?.count ?? 0);
    }

    private async writeResolvedGeo(
        locationId: number,
        candidate: {
            lat: number;
            lng: number;
            name: string;
            geonameid?: number;
        }
    ): Promise<void> {
        await queryRows(
            `UPDATE organization.locations
                SET geo = jsonb_build_object(
                        'lat', $2::float8,
                        'lng', $3::float8,
                        'source', 'autocomplete',
                        'matchedName', $4::text,
                        'geonameid', $5::int,
                        'verifiedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    )
              WHERE id = $1`,
            [
                locationId,
                candidate.lat,
                candidate.lng,
                candidate.name,
                candidate.geonameid ?? null
            ]
        );
    }
}
