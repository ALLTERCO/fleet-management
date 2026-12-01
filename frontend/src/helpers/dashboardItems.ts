import {footprintFor, type GridMove} from '@/composables/useDashboardGrid';
import {CATALOG_UI_WIDGETS} from '@/helpers/widgetSamples';

import type {useDashboardHistory} from '@/composables/useDashboardHistory';
import type {DashboardItem, DashboardItemWrite} from '@/stores/dashboards';
import type {CardSize, DashboardEntry} from '@/types/dashboard-entry';

// Derived from the catalog, never a second list: the two drifted once and every
// clock item became "Widget config invalid".
const KNOWN_WIDGETS = new Set<string>(CATALOG_UI_WIDGETS);

// Backend kind enum → template's `type` axis (existing branches use this name).
function kindToEntryType(kind: string): DashboardEntry['type'] {
    switch (kind) {
        case 'device':
        case 'entity':
        case 'group':
        case 'location':
        case 'tag':
        case 'action':
            return kind;
        case 'widget':
            return 'ui_widget';
        default:
            return 'unknown';
    }
}

// Backend DashboardItem (Phase 2 typed + legacy fallbacks) → in-memory DashboardEntry.
export function mapItem(it: DashboardItem): DashboardEntry {
    const size = (it.size as CardSize) || '1x1';
    const entryType = kindToEntryType(it.kind);
    const placement = {
        gridX: it.gridX ?? null,
        gridY: it.gridY ?? null,
        mobileLayout: it.mobileLayout ?? null
    };

    if (entryType === 'entity') {
        return {
            ...placement,
            id: it.id,
            type: 'entity',
            size,
            data: {id: it.entitySubId, device: it.deviceId ?? 0}
        };
    }
    if (entryType === 'device') {
        return {
            ...placement,
            id: it.id,
            type: 'device',
            size,
            data: {id: it.deviceId ?? 0, subId: null}
        };
    }
    if (entryType === 'group') {
        return {
            ...placement,
            id: it.id,
            type: 'group',
            size,
            data: {id: it.groupId ?? 0, subId: null}
        };
    }
    if (entryType === 'location') {
        return {
            ...placement,
            id: it.id,
            type: 'location',
            size,
            data: {id: it.locationId ?? 0, subId: null}
        };
    }
    if (entryType === 'tag') {
        return {
            ...placement,
            id: it.id,
            type: 'tag',
            size,
            data: {id: it.tagId ?? 0, subId: null}
        };
    }
    if (entryType === 'action') {
        return {
            ...placement,
            id: it.id,
            type: 'action',
            size,
            data: {id: String(it.actionId ?? 0), subId: null}
        };
    }
    if (entryType === 'ui_widget') {
        if (it.widgetKind && KNOWN_WIDGETS.has(it.widgetKind)) {
            const cfg = it.widgetConfig
                ? {id: it.widgetKind, ...it.widgetConfig}
                : {id: it.widgetKind};
            return {
                ...placement,
                id: it.id,
                type: 'ui_widget',
                size,
                data: cfg
            };
        }
        return {
            ...placement,
            id: it.id,
            type: 'ui_widget',
            size,
            data: {id: 'broken_widget', _raw: null}
        };
    }
    return {
        ...placement,
        id: it.id,
        type: 'unknown',
        size,
        data: {id: 0, subId: null}
    };
}

// Convert the in-memory entry back to the typed wire shape Item.SetAll expects.
export function unmapItem(
    item: DashboardEntry,
    order: number
): DashboardItemWrite {
    const base = {
        deviceId: null as number | null,
        entitySubId: null as string | null,
        groupId: null as number | null,
        locationId: null as number | null,
        tagId: null as number | null,
        actionId: null as number | null,
        widgetKind: null as string | null,
        widgetConfig: null as Record<string, unknown> | null,
        size: item.size ?? '1x1',
        order,
        gridX: item.gridX ?? null,
        gridY: item.gridY ?? null,
        gridW: footprintFor(item.size).w,
        gridH: footprintFor(item.size).h,
        mobileLayout: item.mobileLayout ?? null
    };
    if (item.type === 'entity') {
        return {
            ...base,
            kind: 'entity',
            deviceId: item.data?.device ?? null,
            entitySubId: item.data?.id ?? null
        };
    }
    if (item.type === 'device') {
        return {
            ...base,
            kind: 'device',
            deviceId: item.data?.id ?? item.data?.shellyID ?? null
        };
    }
    if (item.type === 'group') {
        return {
            ...base,
            kind: 'group',
            groupId: Number(item.data?.id) || null
        };
    }
    if (item.type === 'location') {
        return {
            ...base,
            kind: 'location',
            locationId: Number(item.data?.id) || null
        };
    }
    if (item.type === 'tag') {
        return {...base, kind: 'tag', tagId: Number(item.data?.id) || null};
    }
    if (item.type === 'action') {
        return {
            ...base,
            kind: 'action',
            actionId: Number(item.data?.id) || null
        };
    }
    if (item.type === 'ui_widget') {
        const id = item.data?.id;
        if (id && id !== 'broken_widget') {
            const {id: _, ...config} = item.data;
            return {
                ...base,
                kind: 'widget',
                widgetKind: id,
                widgetConfig: Object.keys(config).length > 0 ? config : null
            };
        }
    }
    return {...base, kind: 'widget'};
}

export function snapshotDashboardLayout(items: DashboardEntry[]) {
    return items.map((item) => ({
        item,
        size: item.size,
        x: item.gridX,
        y: item.gridY
    }));
}

export type DashboardLayoutSnapshot = ReturnType<
    typeof snapshotDashboardLayout
>;

export function restoreDashboardLayout(snapshot: DashboardLayoutSnapshot) {
    for (const {item, size, x, y} of snapshot) {
        item.size = size;
        item.gridX = x;
        item.gridY = y;
    }
}

export function recordDashboardResize(options: {
    before: DashboardLayoutSnapshot;
    items: DashboardEntry[];
    id: string;
    size: CardSize;
    moves: GridMove[];
    history: ReturnType<typeof useDashboardHistory>;
    onReflow?(requested: boolean): void;
}) {
    const target = options.items.find(
        (item, index) => String(item.id ?? index) === options.id
    );
    if (!target) return;
    const moves = new Map(options.moves.map((move) => [move.id, move]));
    const after = options.before.map((position, index) => {
        const move = moves.get(String(position.item.id ?? index));
        return {
            ...position,
            size: position.item === target ? options.size : position.size,
            x: move?.x ?? position.x,
            y: move?.y ?? position.y
        };
    });
    if (
        after.every((position, index) => {
            const old = options.before[index];
            return (
                position.size === old.size &&
                position.x === old.x &&
                position.y === old.y
            );
        })
    )
        return;
    const apply = (snapshot: DashboardLayoutSnapshot) => {
        restoreDashboardLayout(snapshot);
        options.onReflow?.(false);
    };
    options.history.execute({
        type: 'resize',
        label: `Resize to ${options.size}`,
        redo: () => apply(after),
        undo: () => apply(options.before)
    });
}

export function resizeDashboardEntry(options: {
    items: DashboardEntry[];
    index: number;
    size: CardSize;
    history: ReturnType<typeof useDashboardHistory>;
    onReflow?(requested: boolean): void;
}) {
    const {items, index, size, history} = options;
    const entry = items[index];
    if (!entry || entry.size === size) return;
    const before = snapshotDashboardLayout(items);
    history.execute({
        type: 'resize',
        label: `Resize to ${size}`,
        redo: () => {
            entry.size = size;
            options.onReflow?.(true);
        },
        undo: () => {
            restoreDashboardLayout(before);
            options.onReflow?.(false);
        }
    });
}
