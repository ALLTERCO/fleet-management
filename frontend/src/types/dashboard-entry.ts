/**
 * Single-source types for items rendered on a dashboard.
 * Shared by the live dashboard renderer and the add-widget catalog preview.
 */

import type {DashboardItem} from '@/stores/dashboards';

// The size vocabulary; its options and rules live in helpers/widgetCatalog.
export type CardSize = '1x1' | '2x1' | '2x2';

export type DashboardEntryType =
    | 'entity'
    | 'device'
    | 'group'
    | 'location'
    | 'tag'
    | 'action'
    | 'ui_widget'
    | 'unknown';

/** Discriminated by `type`. `data` shape depends on `type` — kept loose here
 *  because the renderer interprets it per-branch. The backend stores it as
 *  arbitrary JSON in the dashboard items array. */
export interface DashboardEntry {
    id?: number;
    type: DashboardEntryType;
    size: CardSize;
    data: Record<string, any>;
    /** Grid placement. Null until the card has been positioned, which is the
     *  signal for the grid engine to auto-flow it by order on first load. */
    gridX?: number | null;
    gridY?: number | null;
    mobileLayout?: DashboardItem['mobileLayout'];
}

/** Widget IDs recognised by the renderer for `type === 'ui_widget'`. */
export type UiWidgetId =
    | 'chart_widget'
    | 'gauge_widget'
    | 'stats_summary_widget'
    | 'top_consumers_widget'
    | 'state_timeline_widget'
    | 'activity_heatmap_widget'
    | 'energy_flow_sankey_widget'
    | 'fleet_kpi_strip_widget'
    | 'site_grid_widget'
    | 'maintenance_list_widget'
    | 'cross_site_bar_widget'
    | 'data_table_widget'
    | 'clock_widget'
    | 'broken_widget';
