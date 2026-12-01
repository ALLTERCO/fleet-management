// Dashboard-specific Postgres operations, kept apart from the generic KV module

import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {Registry} from '@platform/rpc/services/Registry';

import {TYPE_TO_KIND} from '../utils/placesDashboardsDashboardItemLegacyMap.util';
import {DashboardItemLegacyMap} from './dashboardItemLegacyMap';

import type {SeededItem} from '../types/placesDashboardsStaticItems.types';

// Re-export for internal callers importing from this module
export {TYPE_TO_KIND} from '../utils/placesDashboardsDashboardItemLegacyMap.util';

export type {TypedRefFields} from '../types/placesDashboardsDashboardItemLegacyMap.types';

import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    getDetectsEntityTypes,
    normalizeStaticItems
} from '../utils/dashboardTemplateStaticItems';
import {collectScopeEntities} from '../utils/placesDashboardsDashboardRegistry.util';

interface DashboardRow {
    id: number;
    organization_id: string | null;
    owner_user_id: string | null;
    name: string;
    dashboard_type: string;
    location_id: number | null;
    group_id: number | null;
    tag_id: number | null;
    created: Date | string;
    updated: Date | string | null;
}

interface MaterializedTemplateItems {
    items: SeededItem[];
    /** Unregistered in-scope devices; non-zero = partial result, surface it. */
    missingDevices: number;
}

/** The dashboard registry's logging part: template materialization, which warns when scope devices are missing. */
interface DashboardRegistryContract {
    addDashboardItem(
        dashboard: number,
        type: number,
        item: number,
        order?: number,
        sub_item?: string | null,
        size?: string
    ): Promise<number>;
    materializeTemplateItems(
        seed: unknown,
        scope: {groupId?: number; locationId?: number; tagId?: number},
        organizationId: string
    ): Promise<MaterializedTemplateItems>;
}

@Injectable()
export class DashboardRegistry implements DashboardRegistryContract {
    private readonly logger = getLogger('DashboardRegistry');

    public constructor(
        private readonly legacyMap: DashboardItemLegacyMap,
        private readonly registry: Registry,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesRead: DevicesReportReadFacade
    ) {}

    public async updateDashboardItemSize(
        dashboard: number,
        itemId: number,
        size: string
    ): Promise<void> {
        const valid = ['1x1', '2x1', '2x2'];
        if (!valid.includes(size)) throw new Error(`Invalid size: ${size}`);
        this.registry.invalidateDbCache('ui.dashboards');
        // The SP bridge omits only DEFAULT NULL args, so pass all 8 with null/false when untouched
        await callMethod('ui.fn_dashboard_item_update_v3', {
            p_dashboard: dashboard,
            p_item_id: itemId,
            p_size: size,
            p_entity_sub_id: null,
            p_widget_config: null,
            p_order: null,
            p_mobile_layout: null,
            p_clear_mobile_layout: false
        });
    }

    public async removeDashboardWidget(
        dashboard: number,
        itemId: number
    ): Promise<void> {
        this.registry.invalidateDbCache('ui.dashboards');
        await callMethod('ui.fn_dashboard_item_remove_v3', {
            p_dashboard: dashboard,
            p_item_id: itemId
        });
    }

    public async reorderDashboardItems(
        dashboard: number,
        itemIds: number[]
    ): Promise<void> {
        this.registry.invalidateDbCache('ui.dashboards');
        await callMethod('ui.fn_dashboard_item_reorder_v3', {
            p_dashboard: dashboard,
            p_item_ids: itemIds
        });
    }

    public async getUIConfig(): Promise<Record<string, unknown>[]> {
        const {rows} = await callMethod('ui.fn_config_fetch', {});
        return rows;
    }

    // Org-ownership check — throws-free existence probe.
    public async dashboardBelongsToOrg(
        dashboardId: number,
        organizationId: string
    ): Promise<boolean> {
        const {rows} = await callMethod('ui.fn_dashboard_belongs_to_org', {
            p_id: dashboardId,
            p_organization_id: organizationId
        });
        return rows[0]?.fn_dashboard_belongs_to_org === true;
    }

    // Validates cross-org refs; the dashboard_scope_single_axis CHECK allows at most one axis
    public async createDashboardScoped(params: {
        organizationId: string;
        ownerUserId: string | null;
        name: string;
        dashboardType: string;
        locationId?: number;
        groupId?: number;
        tagId?: number;
        items?: readonly unknown[];
        activityDetail?: Record<string, unknown>;
    }): Promise<DashboardRow> {
        const {rows} = await callMethod('ui.fn_dashboard_add_scoped', {
            p_organization_id: params.organizationId,
            p_name: params.name,
            p_dashboard_type: params.dashboardType,
            p_location_id: params.locationId ?? null,
            p_group_id: params.groupId ?? null,
            p_tag_id: params.tagId ?? null,
            p_owner_user_id: params.ownerUserId,
            p_items: JSON.stringify(params.items ?? []),
            p_activity_detail: params.activityDetail ?? {}
        });
        this.registry.invalidateDbCache('ui.dashboards');
        return rows[0] as DashboardRow;
    }

    public async addDashboardItem(
        dashboard: number,
        type: number,
        item: number,
        order = 0,
        sub_item: string | null = null,
        size = '1x1'
    ): Promise<number> {
        this.registry.invalidateDbCache('ui.dashboards');
        const kind = TYPE_TO_KIND[type] ?? 'widget';
        const typed = this.legacyMap.legacyToTyped(kind, item, sub_item);
        const {
            rows: [{fn_dashboard_item_add_v3: id}]
        } = await callMethod('ui.fn_dashboard_item_add_v3', {
            p_dashboard: dashboard,
            p_kind: kind,
            ...typed,
            p_order: order,
            p_size: size,
            p_mobile_layout: null
        });
        return id;
    }

    // Returns DashboardItem-shaped objects (without id) ready for insertion
    public async materializeTemplateItems(
        seed: unknown,
        scope: {groupId?: number; locationId?: number; tagId?: number},
        organizationId: string
    ): Promise<MaterializedTemplateItems> {
        const items: SeededItem[] = normalizeStaticItems(seed);
        let order = items.length
            ? Math.max(...items.map((i) => i.order ?? 0)) + 1
            : 0;

        const detects = getDetectsEntityTypes(seed);
        if (detects.length === 0) return {items, missingDevices: 0};

        const {entities, missingDevices} = await this.fetchEntitiesInScope(
            scope,
            detects,
            organizationId
        );
        for (const e of entities) {
            items.push({
                kind: 'entity',
                deviceId: e.deviceId,
                entitySubId: e.subId,
                order: order++,
                size: '1x1',
                mobileLayout: null
            });
        }
        return {items, missingDevices};
    }

    private async fetchEntitiesInScope(
        scope: {groupId?: number; locationId?: number; tagId?: number},
        entityTypes: string[],
        organizationId: string
    ): Promise<{
        entities: Array<{deviceId: number; subId: string; type: string}>;
        missingDevices: number;
    }> {
        const kind = scope.groupId
            ? 'group'
            : scope.locationId
              ? 'location'
              : scope.tagId
                ? 'tag'
                : null;
        const id = scope.groupId ?? scope.locationId ?? scope.tagId ?? null;
        if (!kind || id === null) return {entities: [], missingDevices: 0};

        const shellyIDs = await this.devicesRead.resolveScopeShellyIDs(
            organizationId,
            kind,
            id
        );
        const result = collectScopeEntities(
            shellyIDs,
            new Set(entityTypes),
            (shellyID) => this.devicesRegistry.getDevice(shellyID)
        );

        // Aggregated to one warn — per-shellyID would be noisy at scale.
        if (result.missingDevices > 0) {
            this.logger.warn(
                'template materialization: %d/%d scope devices not in DeviceCollector ' +
                    '(scope=%s id=%s organizationId=%s) — entities omitted from template',
                result.missingDevices,
                shellyIDs.length,
                kind,
                id,
                organizationId
            );
        }
        return result;
    }
}
