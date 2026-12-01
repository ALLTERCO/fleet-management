import {
    type Location,
    type LocationBreadcrumbEntry,
    type LocationEffective,
    type LocationKind
} from '@contracts/location';
import {
    LocationChildrenParamsDto,
    LocationDescendantsParamsDto,
    LocationGetParamsDto,
    LocationListKindsParamsDto,
    LocationListParamsDto,
    LocationPathParamsDto
} from '@contracts/location.params.dto';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {DomainError} from '@platform/shared/errors/domainError';

import {LocationRow} from '../../types/placesDashboardsLocation.types';
import {truncateToAccessible} from '../../utils/placesDashboardsLocationCatalog.util';
import {buildKindsDescribeResponse} from './kindDescriptors';
import {PlacesDashboardsLocationRowsService} from './placesDashboardsLocationRows.service';

import type {Caller} from '@platform/rpc/Caller';

type ListRow = Partial<LocationRow> & {total_count?: number | string};

/** What PlacesDashboardsLocationCatalogService offers its takers. */
interface PlacesDashboardsLocationCatalogServiceContract
    extends Pick<
        PlacesDashboardsLocationCatalogService,
        'get' | 'list' | 'children' | 'descendants' | 'path' | 'listKinds'
    > {}

@Injectable()
export class PlacesDashboardsLocationCatalogService
    implements PlacesDashboardsLocationCatalogServiceContract
{
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly rows: PlacesDashboardsLocationRowsService
    ) {}

    public async get(
        p: LocationGetParamsDto,
        sender: Caller
    ): Promise<Location> {
        const orgId = requireOrganizationId(sender, p);

        const scope =
            await this.identityAccess.readableResourceAllowlistsAsync(sender);
        const result = await callMethod('organization.fn_location_get', {
            p_organization_id: orgId,
            p_id: p.id,
            p_include_summary: p.includeSummary ?? false,
            p_allowed_location_ids: scope.locations,
            p_allowed_device_ids: scope.devices,
            p_allowed_group_ids: scope.groups,
            p_allowed_tag_ids: scope.tags
        });
        const row = result?.rows?.[0] as LocationRow | undefined;
        if (!row)
            throw new DomainError('LocationNotFound', {details: {id: p.id}});
        const loc = this.rows.rowToLocation(row);
        loc.effective = await this.resolveEffective(orgId, row.id);
        return loc;
    }

    private async resolveEffective(
        orgId: string,
        id: number
    ): Promise<LocationEffective> {
        const byId = await this.resolveEffectiveMany(orgId, [id]);
        return byId.get(id) ?? this.rows.emptyEffective();
    }

    private async resolveEffectiveMany(
        orgId: string,
        ids: readonly number[]
    ): Promise<Map<number, LocationEffective>> {
        const out = new Map<number, LocationEffective>();
        if (ids.length === 0) return out;
        const result = await callMethod(
            'organization.fn_location_resolve_effective_many',
            {p_organization_id: orgId, p_ids: ids}
        );
        const rows = (result?.rows ?? []) as {
            id: number;
            timezone: string | null;
            country_code: string | null;
            currency: string | null;
            regulatory_zone: string | null;
            compliance_tags: string[] | null;
        }[];
        for (const r of rows) {
            out.set(r.id, {
                timezone: r.timezone ?? null,
                countryCode: r.country_code ?? null,
                currency: r.currency ?? null,
                regulatoryZone: r.regulatory_zone ?? null,
                complianceTags: r.compliance_tags ?? []
            });
        }
        return out;
    }

    public async list(p: LocationListParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        const rootsOnly = p.rootsOnly ?? p.parentLocationId === null;
        const parentId =
            typeof p.parentLocationId === 'number' ? p.parentLocationId : null;
        // Roots-only plus children-of cannot both hold; SQL ORs them and would widen, so reject
        if (rootsOnly && parentId !== null) {
            throw DomainError.invalidParams(
                'rootsOnly conflicts with a numeric parentLocationId — pass one'
            );
        }
        return this.listLocations(sender, {
            orgId,
            parentId,
            rootsOnly,
            kind: p.kind ?? null,
            query: p.query ?? null,
            limit: p.limit ?? 200,
            offset: p.offset ?? 0,
            includeSummary: p.includeSummary ?? false,
            includeEffective: p.includeEffective ?? false
        });
    }

    // Shared by List and Children; the one filter-to-SQL mapping, every filter is named here
    private async listLocations(
        sender: Caller,
        opts: {
            orgId: string;
            parentId: number | null;
            rootsOnly: boolean;
            kind: LocationKind | null;
            query: string | null;
            limit: number;
            offset: number;
            includeSummary: boolean;
            includeEffective: boolean;
        }
    ) {
        const scope =
            await this.identityAccess.readableResourceAllowlistsAsync(sender);
        const result = await callMethod('organization.fn_location_list', {
            p_organization_id: opts.orgId,
            p_parent_id: opts.parentId,
            p_roots_only: opts.rootsOnly,
            p_limit: opts.limit,
            p_offset: opts.offset,
            p_allowed_ids: scope.locations,
            p_include_summary: opts.includeSummary,
            p_allowed_device_ids: scope.devices,
            p_allowed_group_ids: scope.groups,
            p_allowed_tag_ids: scope.tags,
            p_kind: opts.kind,
            p_query: opts.query
        });
        const rows = (result?.rows ?? []) as ListRow[];
        const total = rows.length > 0 ? Number(rows[0].total_count ?? 0) : 0;
        const items: Location[] = [];
        for (const r of rows) {
            if (r.id == null) continue;
            items.push(this.rows.rowToLocation(r as LocationRow));
        }
        if (opts.includeEffective && items.length > 0) {
            const byId = await this.resolveEffectiveMany(
                opts.orgId,
                items.map((i) => i.id)
            );
            for (const loc of items) {
                const eff = byId.get(loc.id);
                if (eff) loc.effective = eff;
            }
        }
        return buildListResponse(items, total, opts.limit, opts.offset);
    }

    public async children(p: LocationChildrenParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        return this.listLocations(sender, {
            orgId,
            parentId: p.id,
            rootsOnly: false,
            // Children declares neither filter; null keeps the single mapping above authoritative
            kind: null,
            query: null,
            limit: p.limit ?? 200,
            offset: p.offset ?? 0,
            includeSummary: p.includeSummary ?? false,
            includeEffective: p.includeEffective ?? false
        });
    }

    public async descendants(p: LocationDescendantsParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);
        const result = await callMethod(
            'organization.fn_location_descendant_ids',
            {
                p_organization_id: orgId,
                p_location_id: p.id,
                p_include_self: p.includeSelf ?? true
            }
        );
        const candidateIds = ((result?.rows ?? []) as Array<{id: number}>).map(
            (row) => row.id
        );
        const decisions = await Promise.all(
            candidateIds.map((id) =>
                this.identityAccess.canPerformComponentOperationAsync(
                    sender,
                    'locations',
                    'read',
                    id
                )
            )
        );
        return {
            items: candidateIds.filter((_, index) => decisions[index].allowed)
        };
    }

    public async path(p: LocationPathParamsDto, sender: Caller) {
        const orgId = requireOrganizationId(sender, p);

        const result = await callMethod('organization.fn_location_path', {
            p_organization_id: orgId,
            p_id: p.id
        });
        const rows = (result?.rows ?? []) as Array<{
            id: number;
            name: string;
            kind: LocationKind;
        }>;
        if (rows.length === 0)
            throw new DomainError('LocationNotFound', {details: {id: p.id}});
        const items: LocationBreadcrumbEntry[] = rows.map((r) => ({
            id: r.id,
            name: r.name,
            kind: r.kind
        }));
        const visible = truncateToAccessible(
            items,
            await sender.accessibleLocationIds()
        );
        if (visible.length === 0)
            throw new DomainError('LocationNotFound', {details: {id: p.id}});
        return {items: visible};
    }

    public listKinds(_params: LocationListKindsParamsDto) {
        return buildKindsDescribeResponse();
    }
}
