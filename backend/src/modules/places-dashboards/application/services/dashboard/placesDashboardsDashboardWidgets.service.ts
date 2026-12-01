import {
    DASHBOARD_ADD_ITEM_PARAMS_SCHEMA,
    DASHBOARD_REMOVE_ITEM_PARAMS_SCHEMA,
    DASHBOARD_REORDER_ITEMS_PARAMS_SCHEMA,
    DASHBOARD_UPDATE_ITEM_SIZE_PARAMS_SCHEMA
} from '@contracts/dashboard';
import {Injectable} from '@nestjs/common';
import {requireOrganizationId} from '@platform/rpc/scope';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {DashboardRegistry} from '../dashboardRegistry';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {PlacesDashboardsDashboardAccessService} from './placesDashboardsDashboardAccess.service';

import type {Caller} from '@platform/rpc/Caller';

/** What PlacesDashboardsDashboardWidgetsService offers its takers. */
interface PlacesDashboardsDashboardWidgetsServiceContract
    extends Pick<
        PlacesDashboardsDashboardWidgetsService,
        'addItem' | 'updateItemSize' | 'removeItem' | 'reorderItems'
    > {}

@Injectable()
export class PlacesDashboardsDashboardWidgetsService
    implements PlacesDashboardsDashboardWidgetsServiceContract
{
    public constructor(
        private readonly dashboardRegistry: DashboardRegistry,
        private readonly access: PlacesDashboardsDashboardAccessService,
        private readonly events: PlacesDashboardsDeviceEventsService
    ) {}

    public async addItem(rawParams: unknown, sender: Caller) {
        const {
            dashboard,
            type,
            item,
            order = 0,
            sub_item = null,
            size = '1x1'
        } = validateOrThrow<{
            dashboard: number;
            type: number;
            item: number;
            order?: number;
            sub_item?: string | null;
            size?: string;
        }>(rawParams, DASHBOARD_ADD_ITEM_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(dashboard, sender);
        const orgId = requireOrganizationId(sender);
        const newId = await this.dashboardRegistry.addDashboardItem(
            dashboard,
            type,
            item,
            order,
            sub_item,
            size
        );
        this.events.emitDashboardItemsChanged(dashboard, orgId);
        return {id: newId};
    }

    public async updateItemSize(rawParams: unknown, sender: Caller) {
        const {dashboard, itemId, size} = validateOrThrow<{
            dashboard: number;
            itemId: number;
            size: string;
        }>(rawParams, DASHBOARD_UPDATE_ITEM_SIZE_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(dashboard, sender);
        const orgId = requireOrganizationId(sender);
        await this.dashboardRegistry.updateDashboardItemSize(
            dashboard,
            itemId,
            size
        );
        this.events.emitDashboardItemsChanged(dashboard, orgId);
        return {updated: itemId, size};
    }

    public async removeItem(rawParams: unknown, sender: Caller) {
        const {dashboard, itemId} = validateOrThrow<{
            dashboard: number;
            itemId: number;
        }>(rawParams, DASHBOARD_REMOVE_ITEM_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(dashboard, sender);
        const orgId = requireOrganizationId(sender);
        await this.dashboardRegistry.removeDashboardWidget(dashboard, itemId);
        this.events.emitDashboardItemsChanged(dashboard, orgId);
        return {removed: itemId};
    }

    public async reorderItems(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<{
            dashboard: number;
            itemIds: number[];
        }>(rawParams, DASHBOARD_REORDER_ITEMS_PARAMS_SCHEMA);
        await this.access.assertOwnedBySenderOrg(params.dashboard, sender);
        const orgId = requireOrganizationId(sender);
        await this.dashboardRegistry.reorderDashboardItems(
            params.dashboard,
            params.itemIds
        );
        this.events.emitDashboardItemsChanged(params.dashboard, orgId);
        return {reordered: params.itemIds.length};
    }
}
