import {toIso} from '@platform/rpc/utils/pgRows';

import type {
    DashboardItem,
    DashboardItemKind,
    DashboardItemMobileLayout,
    DashboardItemSize,
    DashboardScope,
    DashboardTemplate,
    DashboardTemplateSeed,
    DashboardType,
    TariffMode,
    TariffWindow
} from '@contracts/dashboard';
import type {
    DashboardItemRow,
    DashboardScopeRow,
    DashboardTemplateRow
} from '../types/placesDashboardsRowTransform.types';

export function normaliseTariffMode(raw: unknown): TariffMode {
    if (raw === 'day_night') return 'day_night';
    if (raw === 'tou') return 'tou';
    return 'single';
}

export function tariffWindowArray(raw: unknown): TariffWindow[] | null {
    if (!Array.isArray(raw)) return null;
    const out: TariffWindow[] = [];
    for (const w of raw) {
        if (!w || typeof w !== 'object') continue;
        const r = w as Record<string, unknown>;
        if (typeof r.from !== 'string') continue;
        if (typeof r.to !== 'string') continue;
        if (typeof r.rate !== 'number') continue;
        if (typeof r.label !== 'string') continue;
        out.push({from: r.from, to: r.to, rate: r.rate, label: r.label});
    }
    return out.length > 0 ? out : null;
}

export function isoDateArray(raw: unknown): string[] | null {
    if (!Array.isArray(raw)) return null;
    const out = raw.filter(
        (s): s is string =>
            typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    );
    return out.length > 0 ? out : null;
}

export function rowToScope(row: DashboardScopeRow): DashboardScope {
    const scope: DashboardScope = {};
    if (typeof row.group_id === 'number') scope.groupId = row.group_id;
    if (typeof row.location_id === 'number') scope.locationId = row.location_id;
    if (typeof row.tag_id === 'number') scope.tagId = row.tag_id;
    return scope;
}

export function rowToDashboardItem(row: DashboardItemRow): DashboardItem {
    return {
        id: row.id,
        kind: row.kind as DashboardItemKind,
        deviceId: row.deviceId ?? null,
        entitySubId: row.entitySubId ?? null,
        groupId: row.groupId ?? null,
        locationId: row.locationId ?? null,
        tagId: row.tagId ?? null,
        actionId: row.actionId ?? null,
        widgetKind: row.widgetKind ?? null,
        widgetConfig: row.widgetConfig ?? null,
        order: row.order ?? 0,
        size: (row.size ?? '1x1') as DashboardItemSize,
        mobileLayout: (row.mobileLayout ??
            null) as DashboardItemMobileLayout | null,
        gridX: row.gridX ?? null,
        gridY: row.gridY ?? null,
        gridW: row.gridW ?? null,
        gridH: row.gridH ?? null
    };
}

export function rowToDashboardTemplate(
    row: DashboardTemplateRow
): DashboardTemplate {
    const seed: DashboardTemplateSeed =
        row.seed && typeof row.seed === 'object' ? row.seed : {};
    return {
        key: row.key,
        label: row.label,
        description: row.description ?? null,
        dashboardType: (row.dashboard_type ?? 'classic') as DashboardType,
        organizationId: row.organization_id ?? null,
        isBuiltin: !!row.is_builtin,
        seed,
        createdAt: toIso(row.created_at) ?? '',
        updatedAt: toIso(row.updated_at)
    };
}
