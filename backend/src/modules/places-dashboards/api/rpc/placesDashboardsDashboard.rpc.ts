import {DASHBOARD_DESCRIBE} from '@contracts/dashboard';
import {
    DashboardClearDefaultParamsSchemaDto,
    DashboardDeleteParamsSchemaDto,
    DashboardExportParamsSchemaDto,
    DashboardGetDefaultParamsSchemaDto,
    DashboardGetParamsSchemaDto,
    DashboardItemListParamsSchemaDto,
    DashboardItemRemoveParamsSchemaDto,
    DashboardListParamsSchemaDto,
    DashboardPinParamsSchemaDto,
    DashboardSetDefaultParamsSchemaDto,
    DashboardTemplateDeleteParamsSchemaDto,
    DashboardTemplateGetParamsSchemaDto,
    DashboardTemplateListParamsSchemaDto,
    DashboardUnpinParamsSchemaDto
} from '@contracts/dashboard.params.dto';
import {
    NoRecord,
    RequirePermission,
    RpcController,
    RpcMethod
} from '@platform/rpc/utils/rpcCoreController.util';

import {PlacesDashboardsDashboardActivityService} from '../../application/services/dashboard/placesDashboardsDashboardActivity.service';
import {PlacesDashboardsDashboardCatalogService} from '../../application/services/dashboard/placesDashboardsDashboardCatalog.service';
import {PlacesDashboardsDashboardItemsService} from '../../application/services/dashboard/placesDashboardsDashboardItems.service';
import {PlacesDashboardsDashboardPinsService} from '../../application/services/dashboard/placesDashboardsDashboardPins.service';
import {PlacesDashboardsDashboardSettingsService} from '../../application/services/dashboard/placesDashboardsDashboardSettings.service';
import {PlacesDashboardsDashboardTemplatesService} from '../../application/services/dashboard/placesDashboardsDashboardTemplates.service';
import {PlacesDashboardsDashboardTransferService} from '../../application/services/dashboard/placesDashboardsDashboardTransfer.service';
import {PlacesDashboardsDashboardWidgetsService} from '../../application/services/dashboard/placesDashboardsDashboardWidgets.service';
import {DASHBOARD_RPC} from '../dto/placesDashboardsRpc.dto';
import {PLACES_DASHBOARDS_PERMISSION} from '../permissions/placesDashboardsRpc.permission';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

/** dashboard.* RPC methods: check the call, hand the work to the dashboard services. */
@RpcController({
    name: DASHBOARD_RPC.namespace,
    viewerVisible: DASHBOARD_RPC.viewerVisible
})
export class PlacesDashboardsDashboardRpc {
    public constructor(
        private readonly catalog: PlacesDashboardsDashboardCatalogService,
        private readonly settings: PlacesDashboardsDashboardSettingsService,
        private readonly items: PlacesDashboardsDashboardItemsService,
        private readonly widgets: PlacesDashboardsDashboardWidgetsService,
        private readonly templates: PlacesDashboardsDashboardTemplatesService,
        private readonly pins: PlacesDashboardsDashboardPinsService,
        private readonly transfer: PlacesDashboardsDashboardTransferService,
        private readonly activity: PlacesDashboardsDashboardActivityService
    ) {}

    @NoRecord()
    @RpcMethod(DASHBOARD_RPC.method.Describe)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public describe(): DescribeOutput {
        return DASHBOARD_DESCRIBE;
    }

    @RpcMethod(DASHBOARD_RPC.method.List, {
        params: DashboardListParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async list(p: DashboardListParamsSchemaDto, sender: Caller) {
        return this.catalog.list(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Get, {params: DashboardGetParamsSchemaDto})
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async get(p: DashboardGetParamsSchemaDto, sender: Caller) {
        return this.catalog.get(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.GetSettings)
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboardsByDashboardId)
    public async getSettings(rawParams: unknown, sender: Caller) {
        return this.settings.getSettings(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.SetSettings)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async setSettings(rawParams: unknown, sender: Caller) {
        return this.settings.setSettings(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Create)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.createDashboards)
    public async create(params: unknown, sender: Caller) {
        return this.catalog.create(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Update)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboardsById)
    public async update(params: unknown, sender: Caller) {
        return this.catalog.update(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Delete, {
        params: DashboardDeleteParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.deleteDashboardsById)
    public async delete(p: DashboardDeleteParamsSchemaDto, sender: Caller) {
        return this.catalog.delete(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.DeleteBulk)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.authenticatedWrite)
    public async deleteBulk(params: unknown, sender: Caller) {
        return this.catalog.deleteBulk(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.AddItem)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboard)
    public async addItem(rawParams: unknown, sender: Caller) {
        return this.widgets.addItem(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.UpdateItemSize)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboard)
    public async updateItemSize(rawParams: unknown, sender: Caller) {
        return this.widgets.updateItemSize(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.RemoveItem)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboard)
    public async removeItem(rawParams: unknown, sender: Caller) {
        return this.widgets.removeItem(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ReorderItems)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboard)
    public async reorderItems(rawParams: unknown, sender: Caller) {
        return this.widgets.reorderItems(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Reorder)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboards)
    public async reorder(rawParams: unknown, sender: Caller) {
        return this.catalog.reorder(rawParams, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.GetUIConfig)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.open)
    public async getUIConfig(params: unknown) {
        return this.catalog.getUIConfig(params);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemList, {
        params: DashboardItemListParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboardsByDashboardId)
    public async itemList(p: DashboardItemListParamsSchemaDto, sender: Caller) {
        return this.items.itemList(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemAdd)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async itemAdd(params: unknown, sender: Caller) {
        return this.items.itemAdd(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemAddBulk)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async itemAddBulk(params: unknown, sender: Caller) {
        return this.items.itemAddBulk(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemUpdate)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async itemUpdate(params: unknown, sender: Caller) {
        return this.items.itemUpdate(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemRemove, {
        params: DashboardItemRemoveParamsSchemaDto
    })
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async itemRemove(
        p: DashboardItemRemoveParamsSchemaDto,
        sender: Caller
    ) {
        return this.items.itemRemove(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemReorder)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async itemReorder(params: unknown, sender: Caller) {
        return this.items.itemReorder(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ItemSetAll)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.updateDashboardsByDashboardId
    )
    public async itemSetAll(params: unknown, sender: Caller) {
        return this.items.itemSetAll(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplateList, {
        params: DashboardTemplateListParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async templateList(
        p: DashboardTemplateListParamsSchemaDto,
        sender: Caller
    ) {
        return this.templates.templateList(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplateGet, {
        params: DashboardTemplateGetParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async templateGet(
        p: DashboardTemplateGetParamsSchemaDto,
        sender: Caller
    ) {
        return this.templates.templateGet(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplatePreview)
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async templatePreview(params: unknown, sender: Caller) {
        return this.templates.templatePreview(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplateCreate)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.createDashboards)
    public async templateCreate(params: unknown, sender: Caller) {
        return this.templates.templateCreate(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplateUpdate)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboards)
    public async templateUpdate(params: unknown, sender: Caller) {
        return this.templates.templateUpdate(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplateDelete, {
        params: DashboardTemplateDeleteParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.deleteDashboards)
    public async templateDelete(
        p: DashboardTemplateDeleteParamsSchemaDto,
        sender: Caller
    ) {
        return this.templates.templateDelete(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.TemplateSaveFromDashboard)
    @RequirePermission(
        PLACES_DASHBOARDS_PERMISSION.createDashboardsByDashboardId
    )
    public async templateSaveFromDashboard(params: unknown, sender: Caller) {
        return this.templates.templateSaveFromDashboard(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.GetDefault, {
        params: DashboardGetDefaultParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async getDefault(
        p: DashboardGetDefaultParamsSchemaDto,
        sender: Caller
    ) {
        return this.pins.getDefault(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.SetDefault, {
        params: DashboardSetDefaultParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboardsById)
    public async setDefault(
        p: DashboardSetDefaultParamsSchemaDto,
        sender: Caller
    ) {
        return this.pins.setDefault(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ClearDefault, {
        params: DashboardClearDefaultParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.updateDashboards)
    public async clearDefault(
        p: DashboardClearDefaultParamsSchemaDto,
        sender: Caller
    ) {
        return this.pins.clearDefault(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ListPinned)
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async listPinned(params: unknown, sender: Caller) {
        return this.pins.listPinned(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Pin, {params: DashboardPinParamsSchemaDto})
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboardsById)
    public async pin(p: DashboardPinParamsSchemaDto, sender: Caller) {
        return this.pins.pin(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Unpin, {
        params: DashboardUnpinParamsSchemaDto
    })
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboardsById)
    public async unpin(p: DashboardUnpinParamsSchemaDto, sender: Caller) {
        return this.pins.unpin(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ReorderPins)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboards)
    public async reorderPins(params: unknown, sender: Caller) {
        return this.pins.reorderPins(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Export, {
        params: DashboardExportParamsSchemaDto
    })
    @NoRecord()
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboardsById)
    public async exportDashboard(
        p: DashboardExportParamsSchemaDto,
        sender: Caller
    ) {
        return this.transfer.exportDashboard(p, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Import)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.createDashboards)
    public async importDashboard(params: unknown, sender: Caller) {
        return this.transfer.importDashboard(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.Clone)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.createDashboards)
    public async clone(params: unknown, sender: Caller) {
        return this.transfer.clone(params, sender);
    }

    @RpcMethod(DASHBOARD_RPC.method.ActivityList)
    @RequirePermission(PLACES_DASHBOARDS_PERMISSION.readDashboardsByDashboardId)
    public async activityList(params: unknown, sender: Caller) {
        return this.activity.activityList(params, sender);
    }
}
