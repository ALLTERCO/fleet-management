import {
    DASHBOARD_ITEM_ADD_BULK_PARAMS_SCHEMA,
    DASHBOARD_ITEM_ADD_PARAMS_SCHEMA,
    DASHBOARD_ITEM_REORDER_PARAMS_SCHEMA,
    DASHBOARD_ITEM_SET_ALL_PARAMS_SCHEMA,
    DASHBOARD_ITEM_UPDATE_PARAMS_SCHEMA
} from '@contracts/dashboard';
import {
    DashboardItemListParamsSchemaDto,
    DashboardItemRemoveParamsSchemaDto
} from '@contracts/dashboard.params.dto';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {translatePgError} from '@platform/rpc/types/dbErrors';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {rowToDashboardItem} from '../../utils/placesDashboardsRowTransform.util';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';

import type {Caller} from '@platform/rpc/Caller';
import type {DashboardRow} from '../../types/placesDashboardsRowTransform.types';

/** What PlacesDashboardsDashboardItemsService offers its takers. */
interface PlacesDashboardsDashboardItemsServiceContract
    extends Pick<
        PlacesDashboardsDashboardItemsService,
        | 'itemList'
        | 'itemAdd'
        | 'itemAddBulk'
        | 'itemUpdate'
        | 'itemRemove'
        | 'itemReorder'
        | 'itemSetAll'
    > {}

@Injectable()
export class PlacesDashboardsDashboardItemsService
    implements PlacesDashboardsDashboardItemsServiceContract
{
    public constructor(
        private readonly access: PlacesDashboardsDashboardAccessService,
        private readonly events: PlacesDashboardsDeviceEventsService
    ) {}

    public async itemList(p: DashboardItemListParamsSchemaDto, sender: Caller) {
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const res = await callMethod('ui.fn_dashboard_fetch_v2', {
            p_organization_id: requireOrganizationId(sender),
            p_user_id: sender.getUserId() ?? null
        });
        const row = (res?.rows ?? []).find(
            (r: DashboardRow) => r.id === p.dashboardId
        );
        if (!row) throw new DomainError('DashboardNotFound');
        const items = Array.isArray(row.items) ? row.items : [];
        return {items: items.map(rowToDashboardItem)};
    }

    public async itemAdd(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            dashboardId: number;
            kind: string;
            deviceId?: number | null;
            entitySubId?: string | null;
            groupId?: number | null;
            locationId?: number | null;
            tagId?: number | null;
            actionId?: number | null;
            widgetKind?: string | null;
            widgetConfig?: Record<string, unknown> | null;
            order?: number;
            size?: string;
            mobileLayout?: object | null;
        }>(params, DASHBOARD_ITEM_ADD_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender);
        await this.access.assertDashboardItemRefsBelongToOrg(orgId, p);
        // The SQL function enforces the budget atomically; the cap is passed via env-driven tuning
        await callMethod('ui.fn_dashboard_item_add_v3', {
            p_dashboard: p.dashboardId,
            p_kind: p.kind,
            p_device_id: p.deviceId ?? null,
            p_entity_sub_id: p.entitySubId ?? null,
            p_group_id: p.groupId ?? null,
            p_location_id: p.locationId ?? null,
            p_tag_id: p.tagId ?? null,
            p_action_id: p.actionId ?? null,
            p_widget_kind: p.widgetKind ?? null,
            p_widget_config: p.widgetConfig ?? null,
            p_order: p.order ?? 0,
            p_size: p.size ?? '1x1',
            p_mobile_layout: p.mobileLayout ?? null,
            p_max_items: tuning.dashboard.maxItems
        });
        this.events.emitDashboardItemsChanged(p.dashboardId, orgId);
        return await this.access.fetchDashboard(p.dashboardId, sender);
    }

    public async itemAddBulk(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            dashboardId: number;
            items: Array<{
                kind: string;
                deviceId?: number | null;
                entitySubId?: string | null;
                groupId?: number | null;
                locationId?: number | null;
                tagId?: number | null;
                actionId?: number | null;
                widgetKind?: string | null;
                widgetConfig?: Record<string, unknown> | null;
                order?: number;
                size?: string;
                mobileLayout?: object | null;
            }>;
        }>(params, DASHBOARD_ITEM_ADD_BULK_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender);
        await this.access.assertDashboardItemRefsBatchBelongToOrg(
            orgId,
            p.items
        );
        // Budget enforced atomically inside the SQL function.
        await callMethod('ui.fn_dashboard_item_add_bulk', {
            p_dashboard: p.dashboardId,
            p_items: JSON.stringify(p.items),
            p_max_items: tuning.dashboard.maxItems
        });
        this.events.emitDashboardItemsChanged(p.dashboardId, orgId);
        return await this.access.fetchDashboard(p.dashboardId, sender);
    }

    public async itemUpdate(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            dashboardId: number;
            itemId: number;
            size?: string;
            entitySubId?: string | null;
            widgetConfig?: Record<string, unknown> | null;
            order?: number;
            mobileLayout?: object | null;
        }>(params, DASHBOARD_ITEM_UPDATE_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender);
        const clearMobile =
            Object.hasOwn(p, 'mobileLayout') && p.mobileLayout === null;
        const res = await callMethod('ui.fn_dashboard_item_update_v3', {
            p_dashboard: p.dashboardId,
            p_item_id: p.itemId,
            p_size: p.size ?? null,
            p_entity_sub_id: p.entitySubId ?? null,
            p_widget_config: p.widgetConfig ?? null,
            p_order: p.order ?? null,
            p_mobile_layout: clearMobile ? null : (p.mobileLayout ?? null),
            p_clear_mobile_layout: clearMobile
        });
        const ok = res?.rows?.[0]?.fn_dashboard_item_update_v3 ?? false;
        if (!ok) throw new DomainError('DashboardItemNotFound');
        this.events.emitDashboardItemsChanged(p.dashboardId, orgId);
        return await this.access.fetchDashboard(p.dashboardId, sender);
    }

    public async itemRemove(
        p: DashboardItemRemoveParamsSchemaDto,
        sender: Caller
    ) {
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender);
        const res = await callMethod('ui.fn_dashboard_item_remove_v3', {
            p_dashboard: p.dashboardId,
            p_item_id: p.itemId
        });
        const ok = res?.rows?.[0]?.fn_dashboard_item_remove_v3 ?? false;
        if (!ok) throw new DomainError('DashboardItemNotFound');
        this.events.emitDashboardItemsChanged(p.dashboardId, orgId);
        return await this.access.fetchDashboard(p.dashboardId, sender);
    }

    public async itemReorder(params: unknown, sender: Caller) {
        const p = validateOrThrow<{dashboardId: number; itemIds: number[]}>(
            params,
            DASHBOARD_ITEM_REORDER_PARAMS_SCHEMA
        );
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender);
        await callMethod('ui.fn_dashboard_item_reorder_v3', {
            p_dashboard: p.dashboardId,
            p_item_ids: p.itemIds
        });
        this.events.emitDashboardItemsChanged(p.dashboardId, orgId);
        return await this.access.fetchDashboard(p.dashboardId, sender);
    }

    public async itemSetAll(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            dashboardId: number;
            items: Array<{
                kind: string;
                deviceId?: number | null;
                entitySubId?: string | null;
                groupId?: number | null;
                locationId?: number | null;
                tagId?: number | null;
                actionId?: number | null;
                widgetKind?: string | null;
                widgetConfig?: Record<string, unknown> | null;
                order?: number;
                size?: string;
                mobileLayout?: object | null;
            }>;
            expectedRevision?: number;
        }>(params, DASHBOARD_ITEM_SET_ALL_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(p.dashboardId, sender);
        const orgId = requireOrganizationId(sender);
        if (p.items.length > tuning.dashboard.maxItems) {
            throw DomainError.invalidParams(
                `items exceeds max (${tuning.dashboard.maxItems})`
            );
        }
        await this.access.assertDashboardItemRefsBatchBelongToOrg(
            orgId,
            p.items
        );
        try {
            await callMethod('ui.fn_dashboard_item_set_all', {
                p_dashboard: p.dashboardId,
                p_items: JSON.stringify(p.items),
                p_expected_revision: p.expectedRevision ?? null
            });
        } catch (err: unknown) {
            if (err instanceof DomainError) throw err;
            // FM002 = the layout was edited from a stale revision.
            throw translatePgError(err, 'dashboard item set all', {
                customCodes: {FM002: 'ResourceConflict'}
            });
        }
        this.events.emitDashboardItemsChanged(p.dashboardId, orgId);
        return await this.access.fetchDashboard(p.dashboardId, sender);
    }
}
