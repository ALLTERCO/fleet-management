import type {DashboardItem} from '@contracts/dashboard';

/** The scope columns of a dashboard row: the group, location or tag the dashboard is scoped to. */
export interface DashboardScopeRow {
    group_id?: unknown;
    location_id?: unknown;
    tag_id?: unknown;
}

/** A dashboard item as the database function returns it (camelCase keys); absent keys read as null. */
export interface DashboardItemRow {
    id: number;
    kind: string;
    deviceId?: DashboardItem['deviceId'];
    entitySubId?: DashboardItem['entitySubId'];
    groupId?: DashboardItem['groupId'];
    locationId?: DashboardItem['locationId'];
    tagId?: DashboardItem['tagId'];
    actionId?: DashboardItem['actionId'];
    widgetKind?: DashboardItem['widgetKind'];
    widgetConfig?: DashboardItem['widgetConfig'];
    order?: DashboardItem['order'];
    size?: string;
    mobileLayout?: string | null;
    gridX?: DashboardItem['gridX'];
    gridY?: DashboardItem['gridY'];
    gridW?: DashboardItem['gridW'];
    gridH?: DashboardItem['gridH'];
}

/** A row of the dashboard template functions: the seed is stored JSON, read back untyped. */
export interface DashboardTemplateRow {
    key: string;
    label: string;
    description?: string | null;
    dashboard_type?: string | null;
    organization_id?: string | null;
    is_builtin?: unknown;
    seed?: unknown;
    created_at?: Date | string | null;
    updated_at?: Date | string | null;
}

/** A dashboard row with its items. */
export interface DashboardRow extends DashboardScopeRow {
    id: number;
    organization_id: string | null;
    owner_user_id?: unknown;
    name: string;
    dashboard_type?: string | null;
    is_default?: unknown;
    is_pinned?: boolean | null;
    display_order?: unknown;
    settings?: unknown;
    items?: unknown;
    created?: Date | string | null;
    updated?: Date | string | null;
    revision?: unknown;
}

/** A pinned-dashboard row of the pin list database function. */
export interface DashboardPinRow {
    dashboard_id: number;
    sort_order: number;
    pinned_at?: Date | string | null;
}
