/** Grafana JSON ↔ FM Dashboard codec. Pure; floor schemaVersion via tuning. */

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {incrementCounter} from '@platform/observability/Observability';
import {DomainError} from '@platform/shared/errors/domainError';
import {getLogger} from '@platform/shared/services/logging/logger';

import {PLACES_METRIC} from '../types/placesDashboardsMetrics.types';
import {
    grafanaTypeToKind,
    gridToSize,
    itemToGrafanaRef,
    refreshIntervalToGrafana
} from '../utils/placesDashboardsDashboardGrafanaCodec.util';

import type {
    Dashboard,
    DashboardItem,
    DashboardItemKind,
    DashboardItemMobileLayout,
    DashboardItemSize,
    DashboardSettings,
    DashboardType
} from '@contracts/dashboard';

// FM size → Grafana grid (24-col). Inverse map below.
const SIZE_TO_GRID: Record<DashboardItemSize, {w: number; h: number}> = {
    '1x1': {w: 6, h: 4},
    '2x1': {w: 12, h: 4},
    '1x2': {w: 6, h: 8},
    '2x2': {w: 12, h: 8},
    '4x1': {w: 24, h: 4},
    '4x2': {w: 24, h: 8},
    '4x4': {w: 24, h: 16}
};

const KIND_TO_GRAFANA: Record<DashboardItemKind, string> = {
    device: 'text',
    entity: 'stat',
    group: 'row',
    location: 'row',
    tag: 'row',
    action: 'text',
    widget: 'text'
};

interface GrafanaPanel {
    id: number;
    title: string;
    type: string;
    gridPos: {x: number; y: number; w: number; h: number};
    targets?: Array<{refId?: string; fmRefId?: number; fmKind?: string}>;
    fmSubItem?: string | null;
    fmMobileLayout?: DashboardItemMobileLayout | null;
}

interface GrafanaTemplatingVar {
    name: string;
    type: string;
    current?: {value: number | string};
}

interface GrafanaDashboard {
    schemaVersion: number;
    title: string;
    tags?: string[];
    panels: GrafanaPanel[];
    templating?: {list: GrafanaTemplatingVar[]};
    time?: {from: string; to: string};
    refresh?: string;
    annotations?: {list?: Array<{name: string; query?: unknown}>};
    __fm_settings?: DashboardSettings;
    __fm_dashboardType?: DashboardType;
    uid?: string;
}

interface ImportedDashboard {
    name: string;
    dashboardType: DashboardType;
    scope: {groupId?: number; locationId?: number; tagId?: number};
    settings?: Partial<DashboardSettings>;
    items: Array<Omit<DashboardItem, 'id'>>;
}

/** Dashboard export to Grafana JSON and import from Grafana or FM-native JSON. */
interface DashboardGrafanaCoding {
    toGrafana(dash: Dashboard): GrafanaDashboard;
    fromGrafana(raw: unknown): ImportedDashboard;
    fromFmJson(raw: unknown): ImportedDashboard;
}

/** Converts dashboards to and from Grafana JSON and FM-native JSON. */
@Injectable()
export class DashboardGrafanaCodec implements DashboardGrafanaCoding {
    private readonly logger = getLogger('dashboard-grafana-codec');

    public toGrafana(dash: Dashboard): GrafanaDashboard {
        const panels: GrafanaPanel[] = dash.items.map((it, idx) => {
            const grid = SIZE_TO_GRID[it.size] ?? SIZE_TO_GRID['1x1'];
            const x = (idx * grid.w) % 24;
            const y = Math.floor((idx * grid.w) / 24) * grid.h;
            const {refId, subItem} = itemToGrafanaRef(it);
            return {
                id: it.id,
                title: `${it.kind}:${refId}`,
                type: KIND_TO_GRAFANA[it.kind],
                gridPos: {x, y, w: grid.w, h: grid.h},
                targets: [{fmRefId: refId, fmKind: it.kind, refId: 'A'}],
                fmSubItem: subItem,
                fmMobileLayout: it.mobileLayout
            };
        });

        const tags: string[] = [`fm:${dash.dashboardType}`];
        if (dash.scope.groupId) tags.push(`fm:groupId:${dash.scope.groupId}`);
        if (dash.scope.locationId) {
            tags.push(`fm:locationId:${dash.scope.locationId}`);
        }
        if (dash.scope.tagId) tags.push(`fm:tagId:${dash.scope.tagId}`);

        return {
            schemaVersion: tuning.dashboard.grafanaSchemaVersionWrite,
            title: dash.name,
            tags,
            panels,
            templating: {list: []},
            time: {from: 'now-7d', to: 'now'},
            refresh: refreshIntervalToGrafana(dash.settings.refreshInterval),
            annotations: {list: []},
            __fm_settings: dash.settings,
            __fm_dashboardType: dash.dashboardType,
            uid: `fm-${dash.id}`
        };
    }

    public fromGrafana(raw: unknown): ImportedDashboard {
        if (!raw || typeof raw !== 'object') {
            throw new DomainError('DashboardImportSchemaMismatch');
        }
        const j = raw as GrafanaDashboard;
        if (
            typeof j.schemaVersion !== 'number' ||
            j.schemaVersion < tuning.dashboard.grafanaSchemaVersionFloor
        ) {
            throw new DomainError('DashboardImportUnsupportedGrafanaVersion');
        }
        if (typeof j.title !== 'string' || !Array.isArray(j.panels)) {
            throw new DomainError('DashboardImportSchemaMismatch');
        }

        // Pull dashboardType + scope from FM-emitted tags or annotations.
        const tags = Array.isArray(j.tags) ? j.tags : [];
        const dashboardType: DashboardType =
            j.__fm_dashboardType ??
            (tags
                .map((t) =>
                    /^fm:(classic|analytics|overview|energy|environment|control|safety)$/.exec(
                        t
                    )
                )
                .find((m) => m !== null)?.[1] as DashboardType | undefined) ??
            'classic';
        const scope: ImportedDashboard['scope'] = {};
        for (const t of tags) {
            const m = /^fm:(group|location|tag)Id:(\d+)$/.exec(t);
            if (!m) continue;
            const v = +m[2];
            if (m[1] === 'group') scope.groupId = v;
            if (m[1] === 'location') scope.locationId = v;
            if (m[1] === 'tag') scope.tagId = v;
        }

        const items: ImportedDashboard['items'] = [];
        for (let i = 0; i < j.panels.length; i++) {
            const p = j.panels[i];
            const kind: DashboardItemKind =
                (p.targets?.[0]?.fmKind as DashboardItemKind | undefined) ??
                grafanaTypeToKind(p.type);
            const refId =
                typeof p.targets?.[0]?.fmRefId === 'number'
                    ? p.targets[0].fmRefId
                    : 0;
            const size = gridToSize(p.gridPos?.w ?? 6, p.gridPos?.h ?? 4);
            items.push(
                this.grafanaRefToItem(
                    kind,
                    refId,
                    p.fmSubItem ?? null,
                    i,
                    size,
                    p.fmMobileLayout ?? null
                )
            );
        }

        return {
            name: j.title,
            dashboardType,
            scope,
            settings: j.__fm_settings,
            items
        };
    }

    // FM-native format = the Dashboard shape itself.
    public fromFmJson(raw: unknown): ImportedDashboard {
        if (!raw || typeof raw !== 'object') {
            throw new DomainError('DashboardImportSchemaMismatch');
        }
        const j = raw as Partial<Dashboard>;
        if (typeof j.name !== 'string' || typeof j.dashboardType !== 'string') {
            throw new DomainError('DashboardImportSchemaMismatch');
        }
        const items = Array.isArray(j.items) ? j.items : [];
        return {
            name: j.name,
            dashboardType: j.dashboardType as DashboardType,
            scope: j.scope ?? {},
            settings: j.settings,
            items: items.map((it, idx) => ({
                kind: it.kind,
                deviceId: it.deviceId ?? null,
                entitySubId: it.entitySubId ?? null,
                groupId: it.groupId ?? null,
                locationId: it.locationId ?? null,
                tagId: it.tagId ?? null,
                actionId: it.actionId ?? null,
                widgetKind: it.widgetKind ?? null,
                widgetConfig: it.widgetConfig ?? null,
                order: typeof it.order === 'number' ? it.order : idx,
                size: it.size,
                mobileLayout: it.mobileLayout ?? null,
                gridX: it.gridX ?? null,
                gridY: it.gridY ?? null,
                gridW: it.gridW ?? null,
                gridH: it.gridH ?? null
            }))
        };
    }

    // Inverse of itemToGrafanaRef — Grafana panel back into a typed item.
    private grafanaRefToItem(
        kind: DashboardItemKind,
        refId: number,
        subItem: string | null,
        order: number,
        size: DashboardItemSize,
        mobileLayout: DashboardItemMobileLayout | null
    ): Omit<DashboardItem, 'id'> {
        const base = {
            kind,
            deviceId: null,
            entitySubId: null,
            groupId: null,
            locationId: null,
            tagId: null,
            actionId: null,
            widgetKind: null,
            widgetConfig: null,
            order,
            size,
            mobileLayout
        } as Omit<DashboardItem, 'id'>;
        switch (kind) {
            case 'device':
                return {...base, deviceId: refId || null};
            case 'entity':
                return {...base, deviceId: refId || null, entitySubId: subItem};
            case 'group':
                return {...base, groupId: refId || null};
            case 'location':
                return {...base, locationId: refId || null};
            case 'tag':
                return {...base, tagId: refId || null};
            case 'action':
                return {...base, actionId: refId || null};
            default: {
                let cfg: Record<string, unknown> | null = null;
                if (subItem) {
                    try {
                        const parsed = JSON.parse(subItem);
                        if (parsed && typeof parsed === 'object') cfg = parsed;
                    } catch (err) {
                        // Count and drop poison widget config so ops sees recurring malformed grafana imports
                        incrementCounter(
                            PLACES_METRIC.dashboardGrafanaWidgetParseErrors
                        );
                        this.logger.debug('grafana widget parse failed', {err});
                    }
                }
                return {
                    ...base,
                    widgetKind: (cfg?.id as string | undefined) ?? null,
                    widgetConfig: cfg
                };
            }
        }
    }
}
