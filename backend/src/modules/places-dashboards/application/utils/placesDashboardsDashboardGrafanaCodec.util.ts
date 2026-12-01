import type {
    DashboardItem,
    DashboardItemKind,
    DashboardItemSize
} from '@contracts/dashboard';

export function gridToSize(w: number, h: number): DashboardItemSize {
    if (w >= 20) return h >= 12 ? '4x4' : h >= 6 ? '4x2' : '4x1';
    if (w >= 9) return h >= 6 ? '2x2' : '2x1';
    return h >= 6 ? '1x2' : '1x1';
}

export function grafanaTypeToKind(t: string): DashboardItemKind {
    if (t === 'stat' || t === 'gauge' || t === 'graph' || t === 'timeseries') {
        return 'entity';
    }
    if (t === 'row') return 'group';
    return 'widget';
}

export function refreshIntervalToGrafana(ms: number): string {
    if (ms <= 0) return '';
    if (ms >= 60_000) return `${Math.round(ms / 60_000)}m`;
    return `${Math.round(ms / 1_000)}s`;
}

// Reduce a typed item to the {refId, subItem} pair Grafana panels carry; pure projection
export function itemToGrafanaRef(it: DashboardItem): {
    refId: number;
    subItem: string | null;
} {
    switch (it.kind) {
        case 'device':
        case 'entity':
            return {refId: it.deviceId ?? 0, subItem: it.entitySubId ?? null};
        case 'group':
            return {refId: it.groupId ?? 0, subItem: null};
        case 'location':
            return {refId: it.locationId ?? 0, subItem: null};
        case 'tag':
            return {refId: it.tagId ?? 0, subItem: null};
        case 'action':
            return {refId: it.actionId ?? 0, subItem: null};
        default:
            return {
                refId: 0,
                subItem: it.widgetConfig
                    ? JSON.stringify(it.widgetConfig)
                    : null
            };
    }
}
