import {
    DASHBOARD_CREATE_PARAMS_SCHEMA,
    DASHBOARD_DELETE_BULK_PARAMS_SCHEMA,
    DASHBOARD_GET_UI_CONFIG_PARAMS_SCHEMA,
    DASHBOARD_REORDER_PARAMS_SCHEMA,
    DASHBOARD_UPDATE_PARAMS_SCHEMA,
    type Dashboard,
    type DashboardType
} from '@contracts/dashboard';
import {
    DashboardDeleteParamsSchemaDto,
    DashboardGetParamsSchemaDto,
    DashboardListParamsSchemaDto
} from '@contracts/dashboard.params.dto';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {resolveCanonicalOrder} from '../../utils/dashboard/canonicalOrder';
import {DashboardRegistry} from '../dashboardRegistry';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';
import {PlacesDashboardsDashboardActivityService} from './placesDashboardsDashboardActivity.service';
import {rowToDashboard} from './rowTransform';

import type {Caller} from '@platform/rpc/Caller';
import type {DashboardRow} from '../../types/placesDashboardsRowTransform.types';

/** What PlacesDashboardsDashboardCatalogService offers its takers. */
interface PlacesDashboardsDashboardCatalogServiceContract
    extends Pick<
        PlacesDashboardsDashboardCatalogService,
        | 'list'
        | 'get'
        | 'create'
        | 'update'
        | 'delete'
        | 'deleteBulk'
        | 'reorder'
        | 'getUIConfig'
    > {}

@Injectable()
export class PlacesDashboardsDashboardCatalogService
    implements PlacesDashboardsDashboardCatalogServiceContract
{
    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly dashboardRegistry: DashboardRegistry,
        private readonly access: PlacesDashboardsDashboardAccessService,
        private readonly activity: PlacesDashboardsDashboardActivityService,
        private readonly events: PlacesDashboardsDeviceEventsService
    ) {}

    // Device is the source of truth for device data; the org's dashboard rows decide access
    public async list(
        p: DashboardListParamsSchemaDto,
        sender: Caller
    ): Promise<{items: Dashboard[]; total: number}> {
        const orgId = requireOrganizationId(sender, p);
        await this.access.ensureBootstrapped(orgId);
        const res = await callMethod('ui.fn_dashboard_fetch_v2', {
            p_organization_id: orgId,
            p_user_id: sender.getUserId() ?? null
        });
        const rows = (res?.rows ?? []).map(rowToDashboard);
        const decisions = await Promise.all(
            rows.map((dashboard: Dashboard) =>
                PlacesDashboardsDashboardCatalogService.canReadDashboard(
                    sender,
                    dashboard
                )
            )
        );
        const items = rows.filter(
            (_: Dashboard, index: number) => decisions[index]
        );
        return {items, total: items.length};
    }

    // The item check runs in the body: only the fetched row knows its place.
    public async get(
        p: DashboardGetParamsSchemaDto,
        sender: Caller
    ): Promise<Dashboard> {
        const orgId = requireOrganizationId(sender);
        await this.access.ensureBootstrapped(orgId);
        const res = await callMethod('ui.fn_dashboard_fetch_v2', {
            p_organization_id: orgId,
            p_user_id: sender.getUserId() ?? null
        });
        const row = (res?.rows ?? []).find((r: DashboardRow) => r.id === p.id);
        if (!row) throw DomainError.notFound('dashboard', String(p.id));
        const dashboard = rowToDashboard(row);
        if (
            !(await PlacesDashboardsDashboardCatalogService.canReadDashboard(
                sender,
                dashboard
            ))
        ) {
            throw new DomainError('PermissionDenied');
        }
        return dashboard;
    }

    public async create(params: unknown, sender: Caller): Promise<Dashboard> {
        const p = validateOrThrow<{
            organizationId?: string;
            name: string;
            dashboardType: DashboardType;
            scope?: {
                locationId?: number;
                groupId?: number;
                tagId?: number;
            };
        }>(params, DASHBOARD_CREATE_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);
        const scope = p.scope ?? {};

        try {
            const row = await this.dashboardRegistry.createDashboardScoped({
                organizationId: orgId,
                ownerUserId: sender.getUserId() ?? null,
                name: p.name.trim(),
                dashboardType: p.dashboardType,
                locationId: scope.locationId,
                groupId: scope.groupId,
                tagId: scope.tagId
            });
            this.events.emitDashboardCreated(row.id, row.name, orgId);
            // Freshly-created dashboards have no items.
            return rowToDashboard({...row, items: []});
        } catch (err: unknown) {
            if (err instanceof DomainError) throw err;
            throw translatePgError(err, 'dashboard create');
        }
    }

    public async update(params: unknown, sender: Caller): Promise<Dashboard> {
        const p = validateOrThrow<{
            id: number;
            name?: string;
            dashboardType?: DashboardType;
            scope?: {
                locationId?: number;
                groupId?: number;
                tagId?: number;
            } | null;
        }>(params, DASHBOARD_UPDATE_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(p.id, sender);
        const orgId = requireOrganizationId(sender);
        const scope = p.scope ?? undefined;
        const clear = p.scope === null;
        try {
            await callMethod('ui.fn_dashboard_update', {
                p_id: p.id,
                p_organization_id: orgId,
                p_name: p.name ?? null,
                p_dashboard_type: p.dashboardType ?? null,
                p_location_id: clear ? null : (scope?.locationId ?? null),
                p_group_id: clear ? null : (scope?.groupId ?? null),
                p_tag_id: clear ? null : (scope?.tagId ?? null),
                p_clear_scope: clear
            });
        } catch (err: unknown) {
            if (err instanceof DomainError) throw err;
            throw translatePgError(err, 'dashboard update');
        }
        const fresh = await this.access.fetchOne(p.id, sender);
        this.events.emitDashboardUpdated(fresh.id, fresh.name, orgId);
        await this.activity.recordActivity({
            dashboardId: fresh.id,
            organizationId: orgId,
            actorUserId: sender.getUserId() ?? null,
            eventKind: 'updated',
            detail: {name: fresh.name}
        });
        return fresh;
    }

    public async delete(
        p: DashboardDeleteParamsSchemaDto,
        sender: Caller
    ): Promise<{deleted: number}> {
        await this.access.assertOwnedBySenderOrg(p.id, sender);
        const orgId = requireOrganizationId(sender);
        await callMethod('ui.fn_dashboard_remove', {
            p_id: p.id
        });
        this.events.emitDashboardDeleted(p.id, orgId);
        return {deleted: p.id};
    }

    // One org-scoped DB call deletes all owned ids; cross-org ids are ignored, not errors
    public async deleteBulk(
        params: unknown,
        sender: Caller
    ): Promise<{deleted: number[]}> {
        const p = validateOrThrow<{ids: number[]}>(
            params,
            DASHBOARD_DELETE_BULK_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        for (const id of new Set(p.ids)) {
            this.identityAccess.requireComponentPermission(
                sender,
                'dashboards',
                'delete',
                id
            );
        }
        const res = await callMethod('ui.fn_dashboard_remove_bulk', {
            p_ids: p.ids,
            p_organization_id: orgId
        });
        const deleted: number[] = (res?.rows ?? []).map(
            (r: {deleted_id: number}) => r.deleted_id
        );
        for (const id of deleted) {
            this.events.emitDashboardDeleted(id, orgId);
        }
        return {deleted};
    }

    public async reorder(rawParams: unknown, sender: Caller) {
        const {ids} = validateOrThrow<{ids: number[]}>(
            rawParams,
            DASHBOARD_REORDER_PARAMS_SCHEMA
        );
        const userId = sender.getUserId();
        if (!userId) throw RpcError.Unauthorized();
        const orgId = requireOrganizationId(sender);
        const canonicalIds = await this.resolveCanonicalOrder(sender, ids);
        await callMethod('ui.fn_dashboard_reorder', {
            p_user_id: userId,
            p_ids: canonicalIds
        });
        this.events.emitDashboardOrderChanged(userId, orgId, canonicalIds);
        return {ok: true, ids: canonicalIds};
    }

    private async resolveCanonicalOrder(
        sender: Caller,
        callerIds: number[]
    ): Promise<number[]> {
        const orgId = requireOrganizationId(sender);
        await this.access.ensureBootstrapped(orgId);
        const res = await callMethod('ui.fn_dashboard_fetch_v2', {
            p_organization_id: orgId,
            p_user_id: null
        });
        const visibleIds = (res?.rows ?? [])
            .map((r: {id: number}) => r.id)
            .filter(
                (id: number) =>
                    sender.evaluateComponentPermission({
                        component: 'dashboards',
                        operation: 'read',
                        itemId: id
                    }) === true
            );
        return resolveCanonicalOrder(visibleIds, callerIds);
    }

    public async getUIConfig(params: unknown) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            DASHBOARD_GET_UI_CONFIG_PARAMS_SCHEMA
        );
        return await this.dashboardRegistry.getUIConfig();
    }

    // A location grant reaches a dashboard through its scoped place, so the check carries it
    private static async canReadDashboard(
        sender: Caller,
        dashboard: Dashboard
    ): Promise<boolean> {
        const places = await sender.accessibleLocationIds();
        const byPlace = places !== null && places.length > 0;
        return sender.evaluateComponentPermission({
            component: 'dashboards',
            operation: 'read',
            itemId: dashboard.id,
            locationId: byPlace ? dashboard.scope.locationId : undefined
        });
    }
}
