import {type GridItemHTMLElement, GridStack} from 'gridstack';

import type {InjectionKey} from 'vue';
// Positioning styles ship with the library; imported here beside the only code
// that creates a grid so the dependency stays in one place.
import 'gridstack/dist/gridstack.min.css';
import {type CardSize, WIDGET_SIZES} from '@/helpers/widgetCatalog';

export const DASHBOARD_GRID_MANAGED: InjectionKey<boolean> = Symbol(
    'dashboard-grid-managed'
);

/** Where a card sits and how much room it takes. */
export interface GridPlacement {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** One card's footprint, keyed so a move can be matched back to the model. */
export interface GridMove extends GridPlacement {
    id: string;
}

// A CardSize string IS its footprint ('2x1' = two wide, one tall), so parse it
// rather than keep a lookup table that could drift from the vocabulary in
// widgetCatalog or from the CASE in migration 20021.
export function footprintFor(size: CardSize | undefined): {
    w: number;
    h: number;
} {
    const [w, h] = String(size ?? '1x1')
        .split('x')
        .map(Number);
    return {
        w: Number.isFinite(w) && w > 0 ? w : 1,
        h: Number.isFinite(h) && h > 0 ? h : 1
    };
}

/** Read a numeric CSS custom property, falling back when it is absent. */
function readPx(el: HTMLElement, prop: string, fallback: number): number {
    const parsed = Number.parseFloat(
        getComputedStyle(el).getPropertyValue(prop)
    );
    return Number.isFinite(parsed) ? parsed : fallback;
}

/** Columns that fit the container at the current cell size. At least one. */
export function columnsFor(containerWidth: number, cell: number, gap: number) {
    if (containerWidth <= 0 || cell <= 0) return 1;
    return Math.max(1, Math.floor((containerWidth + gap) / (cell + gap)));
}

export interface GridItem {
    id: string;
    x?: number;
    y?: number;
    w: number;
    h: number;
    allowedSizes?: readonly CardSize[];
}

export interface GridResizeResult {
    id: string;
    size: CardSize;
    moves: GridMove[];
    cancelled?: boolean;
}

export interface DashboardGridHandle {
    sync(items: GridItem[], options?: {reflow?: boolean}): void;
    columns(): number;
    isInteracting(): boolean;
    /** Re-measure and re-lay-out; call on container resize. */
    refresh(): void;
    /** Dragging is only offered while the dashboard is in edit mode. */
    setMovable(movable: boolean): void;
    destroy(): void;
}

export interface DashboardGridOptions {
    container: HTMLElement;
    movable: boolean;
    onMoved(moves: GridMove[]): void;
    onSettled?(moves: GridMove[]): void;
    onResizeStart?(moves: GridMove[]): void;
    onResizeEnd?(result: GridResizeResult): void;
}

/**
 * Attach GridStack to an element Vue has already rendered.
 *
 * Vue owns the item elements; GridStack is told about them rather than
 * creating them, so a re-render never fights the library for the same nodes.
 */
export function createDashboardGrid(
    options: DashboardGridOptions
): DashboardGridHandle {
    const {container} = options;
    // Cell size and gap are owned by the stylesheet (--grid-cell / --card-grid-gap
    // in card-base.css, with the responsive overrides). Read them so the
    // breakpoints keep one home instead of being restated here.
    const gap = readPx(container, '--card-grid-gap', 12);
    const cell = readPx(container, '--grid-cell', 200);

    const initializedGrid = GridStack.init(
        {
            cellHeight: cell,
            margin: gap / 2,
            column: columnsFor(container.clientWidth, cell, gap),
            // Cards settle upward into gaps instead of leaving holes — the
            // behaviour `grid-auto-flow: dense` gave the old CSS grid.
            float: false,
            disableResize: !options.movable,
            resizable: {handles: 'se'},
            disableDrag: !options.movable,
            // A long press starts a drag on touch so a tap still activates
            // the card, matching what the previous implementation offered.
            draggable: {
                handle: '.grid-stack-item-content',
                cancel: '.ui-resizable-handle,input,textarea,button,select,option'
            }
        },
        container
    );
    // init returns null only when the element is already a grid. Silently
    // carrying on would leave a dashboard that looks draggable and is not.
    if (!initializedGrid) {
        throw new Error(
            'GridStack.init returned no grid for the dashboard container'
        );
    }

    const grid = initializedGrid;
    let measuredWidth = container.clientWidth;
    let measuredCell = cell;
    let measuredGap = gap;
    let synchronizing = false;
    let resizing = false;
    let dragging = false;
    const footprints = new Map<string, {w: number; h: number}>();
    let cancelled = false;
    let resizeElement: GridItemHTMLElement | null = null;
    let armedElement: GridItemHTMLElement | null = null;
    let pointerId: number | null = null;
    let beforeResize: GridMove[] = [];
    const sizes = new Map<string, readonly CardSize[]>();

    function placements(): GridMove[] {
        return grid.engine.nodes
            .map((node) => ({
                id: String(node.id ?? ''),
                x: node.x ?? 0,
                y: node.y ?? 0,
                w: node.w ?? 1,
                h: node.h ?? 1
            }))
            .filter((move) => move.id !== '');
    }

    function settle(change: () => void, publishLayout = false) {
        synchronizing = true;
        try {
            grid.batchUpdate();
            change();
        } finally {
            grid.batchUpdate(false);
            synchronizing = false;
        }
        if (publishLayout && !resizing) options.onSettled?.(placements());
    }

    grid.on('change', () => {
        if (!synchronizing && !resizing) options.onMoved(placements());
    });

    grid.on('dragstart', () => {
        dragging = true;
    });
    grid.on('dragstop', () => {
        queueMicrotask(() => {
            dragging = false;
        });
    });

    grid.on('resizestart', (_event, element) => {
        resizing = true;
        cancelled = false;
        resizeElement = element;
        beforeResize = placements();
        options.onResizeStart?.(beforeResize);
    });
    grid.on('resizestop', (_event, element) => {
        const node = element.gridstackNode;
        if (!node) return;
        const id = String(node.id);
        const before = beforeResize.find((move) => move.id === id);
        const original = footprints.get(id) ?? {
            w: before?.w ?? 1,
            h: before?.h ?? 1
        };
        const width = node.w === before?.w ? original.w : (node.w ?? 1);
        const height = node.h === before?.h ? original.h : (node.h ?? 1);
        const unchanged = placements().every((move) =>
            beforeResize.some(
                (previous) =>
                    previous.id === move.id &&
                    previous.x === move.x &&
                    previous.y === move.y &&
                    previous.w === move.w &&
                    previous.h === move.h
            )
        );
        cancelled ||= unchanged;
        const allowed = sizes.get(id) ?? WIDGET_SIZES.map(({value}) => value);
        const size = [...allowed].sort((a, b) => {
            const x = footprintFor(a),
                y = footprintFor(b);
            return (
                Math.abs(x.w - width) +
                Math.abs(x.h - height) -
                Math.abs(y.w - width) -
                Math.abs(y.h - height)
            );
        })[0];
        if (!size) return;
        settle(() => {
            if (cancelled)
                grid.load(
                    beforeResize.map((move) => ({...move})),
                    false
                );
            else {
                grid.update(element, footprintFor(size));
                grid.compact();
            }
        });
        options.onResizeEnd?.({id, size, moves: placements(), cancelled});
        resizeElement = null;
        armedElement = null;
        pointerId = null;
        queueMicrotask(() => {
            resizing = false;
        });
    });
    function armResize(event: PointerEvent) {
        if (
            !(event.target instanceof HTMLElement) ||
            !event.target.closest('.ui-resizable-handle')
        )
            return;
        armedElement =
            event.target.closest<GridItemHTMLElement>('.grid-stack-item');
        pointerId = event.pointerId;
    }
    function cancelResize(event: PointerEvent) {
        if (pointerId !== null && pointerId !== event.pointerId) return;
        const element = resizeElement ?? armedElement;
        if (!element) return;
        cancelled = true;
        GridStack.getDD().resizable(element, 'destroy');
        grid.prepareDragDrop(element, true);
        armedElement = null;
        pointerId = null;
    }
    container.addEventListener('pointerdown', armResize, true);
    document.addEventListener('pointercancel', cancelResize, true);

    return {
        sync(items, {reflow = false} = {}) {
            settle(
                () => {
                    const elements = new Map(
                        Array.from(container.children)
                            .filter(
                                (element): element is HTMLElement =>
                                    element instanceof HTMLElement &&
                                    element.classList.contains(
                                        'grid-stack-item'
                                    )
                            )
                            .map((element) => [
                                element.getAttribute('gs-id'),
                                element
                            ])
                    );
                    const wanted = new Set(items.map((item) => item.id));
                    for (const node of [...grid.engine.nodes]) {
                        if (
                            node.el &&
                            (!wanted.has(String(node.id)) ||
                                elements.get(String(node.id)) !== node.el)
                        ) {
                            grid.removeWidget(node.el, false);
                        }
                    }
                    sizes.clear();
                    footprints.clear();
                    for (const item of items) {
                        const element = elements.get(item.id);
                        if (!element) continue;
                        const allowed =
                            item.allowedSizes ??
                            WIDGET_SIZES.map(({value}) => value);
                        sizes.set(item.id, allowed);
                        footprints.set(item.id, {w: item.w, h: item.h});
                        if (
                            !grid.engine.nodes.some(
                                (candidate) => candidate.el === element
                            )
                        )
                            grid.makeWidget(element, {...item});
                        grid.update(element, {
                            minW: Math.min(
                                ...allowed.map((size) => footprintFor(size).w)
                            ),
                            maxW: Math.max(
                                ...allowed.map((size) => footprintFor(size).w)
                            ),
                            minH: Math.min(
                                ...allowed.map((size) => footprintFor(size).h)
                            ),
                            maxH: Math.max(
                                ...allowed.map((size) => footprintFor(size).h)
                            ),
                            noResize: allowed.length < 2
                        });
                    }
                    grid.load(
                        items.map(({allowedSizes: _allowed, ...item}) => ({
                            ...item,
                            autoPosition:
                                item.x === undefined || item.y === undefined
                        })),
                        false
                    );
                    if (reflow) grid.compact();
                },
                reflow ||
                    items.some(
                        (item) => item.x === undefined || item.y === undefined
                    )
            );
        },
        isInteracting() {
            return resizing || dragging;
        },
        columns() {
            return grid.getColumn();
        },
        refresh() {
            const width = container.clientWidth;
            const nextCell = readPx(container, '--grid-cell', 200);
            const nextGap = readPx(container, '--card-grid-gap', 12);
            if (
                !width ||
                (width === measuredWidth &&
                    nextCell === measuredCell &&
                    nextGap === measuredGap)
            )
                return;
            measuredWidth = width;
            measuredCell = nextCell;
            measuredGap = nextGap;
            settle(() => {
                grid.cellHeight(nextCell);
                grid.margin(nextGap / 2);
                grid.column(
                    columnsFor(container.clientWidth, nextCell, nextGap),
                    'move'
                );
            });
        },
        setMovable(movable: boolean) {
            grid.enableMove(movable);
            grid.enableResize(movable);
        },
        destroy() {
            // Leave the DOM to Vue; only detach GridStack's own listeners.
            container.removeEventListener('pointerdown', armResize, true);
            document.removeEventListener('pointercancel', cancelResize, true);
            grid.destroy(false);
        }
    };
}
