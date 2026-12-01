// Ensures the country/region/city chain above an addressed location; adopts existing nodes

import {
    type BackfillGeographySummary,
    LOCATION_KINDS,
    type LocationKind,
    type LocationKindFields
} from '@contracts/location';
import {Injectable} from '@nestjs/common';
import {callMethod, queryRows} from '@platform/database/PostgresProvider';
import {isValidCountryCode} from '@platform/shared/services/isoData';

import {
    adopt,
    hasAddressField,
    isUniqueViolation,
    skipped,
    text
} from '../../utils/placesDashboardsGeographyAncestors.util';
import {
    GEOGRAPHY_BACKFILL_KINDS,
    plannedLevels
} from '../../utils/placesDashboardsGeographyAncestorsLocation.util';
import {isValidParentage} from '../../utils/placesDashboardsKindDescriptors.util';
import {GeoReference} from '../geocoding/geocoding';

import type {
    CreatedAncestor,
    GeographyAddress,
    GeographyBackfillRequest,
    GeographyTarget
} from '../../types/placesDashboardsGeographyAncestors.types';
import type {
    EnsuredNode,
    EnsureGeographyResult,
    ExistingNode,
    GeographyLevel
} from '../../types/placesDashboardsGeographyAncestorsLocation.types';
import type {ResolvedAddress} from '../../types/placesDashboardsGeographyAncestorsLocation2.types';

/** Only ever caps the reported list — the counts stay exact. */
const MAX_REPORTED_SKIPS = 20;

interface GeographyBackfillResult {
    summary: BackfillGeographySummary;
    createdAncestors: CreatedAncestor[];
}

/** The geography chain the location component builds on create, update and backfill. */
interface GeographyAncestry {
    ensureGeographyAncestors(
        target: GeographyTarget
    ): Promise<EnsureGeographyResult>;
    backfillGeographyBatch(
        req: GeographyBackfillRequest
    ): Promise<GeographyBackfillResult>;
}

/** Builds and adopts the country/region/city chain above addressed locations. */
@Injectable()
export class GeographyAncestors implements GeographyAncestry {
    public constructor(private readonly geoReference: GeoReference) {}

    /** Ensure the chain above one location, then parent it under the deepest node reached */
    public async ensureGeographyAncestors(
        target: GeographyTarget
    ): Promise<EnsureGeographyResult> {
        // Manual structure wins — a placed location is never moved.
        if (target.parentLocationId !== null)
            return skipped('already-parented');
        const address = GeographyAncestors.readAddress(target.address);
        if (address.countryCode === null) return skipped('no-country-code');
        const levels = plannedLevels(target.kind, address);
        if (levels.length === 0) return skipped('kind-cannot-nest');

        const createdAncestors: CreatedAncestor[] = [];
        let parentId = 0;
        for (const level of levels) {
            const node =
                level === 'country'
                    ? await this.ensureCountryNode(
                          target.organizationId,
                          address.countryCode
                      )
                    : await ensureChildNode(
                          target.organizationId,
                          parentId,
                          level,
                          level === 'region'
                              ? (address.region ?? '')
                              : (address.city ?? '')
                      );
            if (node === null) {
                return {
                    outcome: 'skipped',
                    reason: 'name-taken-by-other-kind',
                    parentLocationId: null,
                    createdAncestors
                };
            }
            if (node.created !== null) createdAncestors.push(node.created);
            parentId = node.id;
        }

        const attached = await attachToParent(
            target.organizationId,
            target.id,
            parentId
        );
        if (!attached) {
            return {
                outcome: 'skipped',
                reason: 'already-parented',
                parentLocationId: null,
                createdAncestors
            };
        }
        return {
            outcome: createdAncestors.length > 0 ? 'created' : 'adopted',
            reason: null,
            parentLocationId: parentId,
            createdAncestors
        };
    }

    /** Cursor-paginated on id so a permanently skipped row cannot stall a loop until null */
    public async backfillGeographyBatch(
        req: GeographyBackfillRequest
    ): Promise<GeographyBackfillResult> {
        const rows = await GeographyAncestors.loadPending(req);
        const summary: BackfillGeographySummary = {
            processed: 0,
            created: 0,
            adopted: 0,
            skipped: 0,
            nextAfterId: null,
            skips: []
        };
        const createdAncestors: CreatedAncestor[] = [];

        for (const row of rows) {
            summary.processed += 1;
            const result = await this.ensureGeographyAncestors({
                organizationId: req.organizationId,
                id: row.id,
                kind: row.kind,
                parentLocationId: row.parent_location_id,
                address: row.address
            });
            createdAncestors.push(...result.createdAncestors);
            summary[result.outcome] += 1;
            if (
                result.reason !== null &&
                summary.skips.length < MAX_REPORTED_SKIPS
            ) {
                summary.skips.push({locationId: row.id, reason: result.reason});
            }
        }

        const last = rows.at(-1);
        summary.nextAfterId =
            rows.length === req.batchSize && last !== undefined
                ? last.id
                : null;
        return {summary, createdAncestors};
    }

    private async ensureCountryNode(
        organizationId: string,
        countryCode: string
    ): Promise<EnsuredNode | null> {
        // A country code identifies the node better than its display name does.
        const byCode = await GeographyAncestors.findCountryByCode(
            organizationId,
            countryCode
        );
        if (byCode !== null) return {id: byCode, created: null};

        const name = await this.countryName(countryCode);
        const lookup = () =>
            GeographyAncestors.findRootByName(organizationId, name);
        const existing = await lookup();
        if (existing !== null) return adopt(existing, 'country');
        return createNode(
            organizationId,
            null,
            'country',
            name,
            {countryCode},
            lookup
        );
    }

    private async countryName(countryCode: string): Promise<string> {
        const countries =
            this.geoReference.cachedCountries() ??
            (await this.geoReference.loadCountries());
        const match = countries.find((c) => c.iso2 === countryCode);
        return match?.name ?? countryCode;
    }

    private static async loadPending(
        req: GeographyBackfillRequest
    ): Promise<PendingRow[]> {
        return queryRows<PendingRow>(
            `SELECT id, kind, parent_location_id, address
           FROM organization.locations
          WHERE organization_id = $1
            AND parent_location_id IS NULL
            AND NULLIF(address->>'countryCode', '') IS NOT NULL
            AND kind = ANY($2::text[])
            AND id > $3
          ORDER BY id
          LIMIT $4`,
            [
                req.organizationId,
                [...GEOGRAPHY_BACKFILL_KINDS],
                req.afterId,
                req.batchSize
            ]
        );
    }

    private static async findCountryByCode(
        organizationId: string,
        countryCode: string
    ): Promise<number | null> {
        const rows = await queryRows<{id: number}>(
            `SELECT id
           FROM organization.locations
          WHERE organization_id = $1
            AND kind = 'country'
            AND upper(country_code) = $2
          ORDER BY id
          LIMIT 1`,
            [organizationId, countryCode]
        );
        return rows[0]?.id ?? null;
    }

    private static async findRootByName(
        organizationId: string,
        name: string
    ): Promise<ExistingNode | null> {
        const rows = await queryRows<ExistingNode>(
            `SELECT id, kind
           FROM organization.locations
          WHERE organization_id = $1
            AND parent_location_id IS NULL
            AND lower(name) = lower($2)
          LIMIT 1`,
            [organizationId, name]
        );
        return rows[0] ?? null;
    }

    private static readAddress(
        address: GeographyAddress | null
    ): ResolvedAddress {
        const raw = text(address?.countryCode)?.toUpperCase() ?? null;
        return {
            countryCode: raw !== null && isValidCountryCode(raw) ? raw : null,
            region: text(address?.region),
            city: text(address?.city)
        };
    }
}

async function ensureChildNode(
    organizationId: string,
    parentLocationId: number,
    kind: 'region' | 'city',
    name: string
): Promise<EnsuredNode | null> {
    const lookup = () =>
        findChildByName(organizationId, parentLocationId, name);
    const existing = await lookup();
    if (existing !== null) return adopt(existing, kind);
    return createNode(organizationId, parentLocationId, kind, name, {}, lookup);
}

async function createNode(
    organizationId: string,
    parentLocationId: number | null,
    kind: GeographyLevel,
    name: string,
    kindFields: LocationKindFields,
    lookup: () => Promise<ExistingNode | null>
): Promise<EnsuredNode | null> {
    try {
        const result = await callMethod('organization.fn_location_create', {
            p_organization_id: organizationId,
            p_name: name,
            p_kind: kind,
            p_parent_location_id: parentLocationId,
            p_sort_order: 0,
            p_kind_fields: kindFields,
            p_custom_fields: {}
        });
        const row = result?.rows?.[0] as {id: number; name: string} | undefined;
        if (row) {
            return {id: row.id, created: {id: row.id, name: row.name}};
        }
    } catch (err: unknown) {
        if (!isUniqueViolation(err)) throw err;
    }
    // A concurrent writer won the sibling-name index — adopt its row.
    const existing = await lookup();
    return existing === null ? null : adopt(existing, kind);
}

// ---- database access --------------------------------------------------------

interface PendingRow {
    id: number;
    kind: LocationKind;
    parent_location_id: number | null;
    address: GeographyAddress | null;
}

async function findChildByName(
    organizationId: string,
    parentLocationId: number,
    name: string
): Promise<ExistingNode | null> {
    const rows = await queryRows<ExistingNode>(
        `SELECT id, kind
           FROM organization.locations
          WHERE organization_id = $1
            AND parent_location_id = $2
            AND lower(name) = lower($3)
          LIMIT 1`,
        [organizationId, parentLocationId, name]
    );
    return rows[0] ?? null;
}

async function attachToParent(
    organizationId: string,
    id: number,
    parentLocationId: number
): Promise<boolean> {
    // The IS NULL guard is the lock: a location parented meanwhile keeps its human placement
    const rows = await queryRows<{id: number}>(
        `UPDATE organization.locations
            SET parent_location_id = $3,
                updated_at = NOW()
          WHERE organization_id = $1
            AND id = $2
            AND parent_location_id IS NULL
      RETURNING id`,
        [organizationId, id, parentLocationId]
    );
    return rows.length > 0;
}
