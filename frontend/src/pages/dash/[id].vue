<template>
    <DashboardLoadingSkeleton
        v-if="!dashboard && loading"
        label="Loading dashboard controls"
    />

    <div v-else-if="error">
        <span>Something went wrong</span>
    </div>

    <div v-else-if="!dashboard && !loading">
        <span>Dashboard not found</span>
    </div>

    <div v-else>
        <DashEditToolbar
            v-if="editMode"
            :inert="saving"
            :aria-busy="saving"
            :can-undo="history.canUndo.value"
            :can-redo="history.canRedo.value"
            @add-widget="modals.addWidget = true"
            @undo="history.undo()"
            @redo="history.redo()"
            @rename="renameVisible = true"
            @save="saveEdit"
            @cancel="cancelEdit"
        />

        <div class="dash-header-row">
            <DashboardBreadcrumb />
        </div>

        <EmptyBlock
            v-if="dashboard!.items.length === 0"
            title="Dashboard is empty"
            description="Pin your most-used devices, groups, charts, or fleet KPIs here for at-a-glance access. You can rearrange and resize cards once they're in."
        >
            <template #icon>
                <i class="fas fa-table-cells-large" />
            </template>
            <template v-if="canEditDashboard" #action>
                <Button type="blue" @click="modals.addWidget = true">
                    Add widget
                </Button>
            </template>
            <template v-else #action>
                <p class="dash-empty-readonly">You have read-only access.</p>
            </template>
        </EmptyBlock>

        <ErrorBoundary v-if="dashboard!.items.length > 0">
        <BentoGrid
            ref="bentoGrid"
            :has-more="page < totalPages"
            :editing="editMode && !saving"
            :layout="gridLayout"
            :reflow="gridReflowRequested"
            @layout-sync="syncLayout"
            @load-more="loadItems"
            @layout-change="applyLayoutChange"
            @resize-start="beginGridResize"
            @resize-end="endGridResize"
        >
            <div
                v-for="(entry, entry_index) in items"
                :key="(entry as DashboardEntry).id ?? entry_index"
                class="grid-stack-item"
                :gs-id="String((entry as DashboardEntry).id ?? entry_index)"
            >
                <div class="grid-stack-item-content">
                    <DashboardEntryView
                        :entry="(entry as DashboardEntry)"
                        :edit-mode="editMode && !saving"
                        :selected="selected === entry_index"
                        @delete="deleteEntry(entry_index)"
                        @cycle-size="cycleEntrySize(entry_index)"
                        @resize="(sz: string) => resizeEntry(entry_index, sz as CardSize)"
                        @open-detail="openEntryDetail(entry as DashboardEntry, entry_index)"
                        @open-preview="openEntryDetail(entry as DashboardEntry, entry_index)"
                        @configure="openConfigure(entry_index)"
                    />
                </div>
            </div>
        </BentoGrid>

        <!-- Outside the grid: GridStack owns its children's geometry, and a
             button that is not a card should not occupy a grid cell. -->
        <button
            v-if="editMode && canEditDashboard"
            type="button"
            class="ec-add-card ec-add-card--standalone"
            title="Add widget"
            @click="modals.addWidget = true"
        >
            <i class="fas fa-plus" />
            <span>Add widget</span>
        </button>
        </ErrorBoundary>

        <div v-if="page < totalPages" class="mt-2 flex h-6 justify-center">
            <Spinner />
        </div>

        <WidgetConfigPanel
            v-if="configuringConfig !== null"
            :config="configuringConfig"
            :size="configuringSize"
            @close="closeConfigure"
            @save="saveWidgetConfig"
        />
        <AddWidgetModal v-if="addWidgetMounted" @added="widgetAdded" />
        <DashRenameModal
            v-if="renameMounted"
            :visible="renameVisible"
            :name="dashboard?.name ?? ''"
            :saving="renameSaving"
            @save="saveRename"
            @close="renameVisible = false"
        />
        <ConfirmationModal ref="modalRefDelete">
            <template #title>
                <h3>
                    You are about to delete a dashboard item!
                    <br />
                    Proceed?
                </h3>
            </template>
            <template #footer></template>
        </ConfirmationModal>

        <DetailOverlay
            v-if="detailEntity"
            :can-resize="canEditDashboard && !saving"
            :entity="detailEntity"
            :size="detailSize"
            :visible="detailVisible"
            @close="closeDetail"
            @update:size="updateDetailSize"
            @after-leave="clearDetail"
        />

        <DetailOverlayShell
            v-if="widgetDetail"
            :visible="widgetDetailVisible"
            data-type="ui_widget"
            @close="closeWidgetDetail"
            @after-leave="clearWidgetDetail"
        >
            <template #default="{close, titleId}">
                <WidgetDetailBody
                    :entry="widgetDetail.entry"
                    :title="widgetDetail.title"
                    :title-id="titleId"
                    @close="close"
                />
            </template>
        </DetailOverlayShell>
    </div>
</template>

<script setup lang="ts">
import '@/styles/card-system.css';

import {storeToRefs} from 'pinia';
import {
    computed,
    defineAsyncComponent,
    nextTick,
    onMounted,
    onUnmounted,
    provide,
    ref,
    watch,
    watchEffect
} from 'vue';
import {useRoute, useRouter} from 'vue-router';

import BentoGrid from '@/components/cards/BentoGrid.vue';
import Button from '@/components/core/Button.vue';
import EmptyBlock from '@/components/core/EmptyBlock.vue';
import ErrorBoundary from '@/components/core/ErrorBoundary.vue';
import Spinner from '@/components/core/Spinner.vue';
import DashboardBreadcrumb from '@/components/dashboard/DashboardBreadcrumb.vue';
import DashboardEntryView from '@/components/dashboard/DashboardEntryView.vue';
import DashboardLoadingSkeleton from '@/components/dashboard/DashboardLoadingSkeleton.vue';
import ConfirmationModal from '@/components/modals/ConfirmationModal.vue';
import {
    ACTIONS_LIST_KEY,
    ENTITY_CACHE_KEY
} from '@/composables/dashboardInjectionKeys';
import {DASHBOARD_CONTEXT_KEY} from '@/composables/useDashboardContext';
import {resolveDashboardDetail} from '@/composables/useDashboardDetailResolver';
import {footprintFor, type GridMove, type GridResizeResult} from '@/composables/useDashboardGrid';
import {useDashboardHistory} from '@/composables/useDashboardHistory';
import useInfiniteScroll from '@/composables/useInfiniteScroll';
import {useMountOnFirstOpen} from '@/composables/useMountOnFirstOpen';
import useRegistry from '@/composables/useRegistry';
import {
    unionComponents,
    unionToSub
} from '@/composables/useVisibleDeviceComponents';
import {registerShortcut} from '@/config/shortcuts';
import {DASHBOARDS_PATH} from '@/constants';
import {ActionBoard, DeviceBoard} from '@/helpers/components';
import {
    type DashboardLayoutSnapshot,
    mapItem,
    recordDashboardResize,
    resizeDashboardEntry,
    restoreDashboardLayout,
    snapshotDashboardLayout,
    unmapItem
} from '@/helpers/dashboardItems';
import {useRpcPermissions} from '@/helpers/rpcPermissions';
import {dashboardEditMode, modals} from '@/helpers/ui';
import {
    allowedSizesForEntity,
    allowedSizesForWidget,
    defaultSizeForWidget,
    nextSizeForEntity,
    WIDGET_SIZES
} from '@/helpers/widgetCatalog';
import {useAuthStore} from '@/stores/auth';
import {useDashboardChromeStore} from '@/stores/dashboardChrome';
import {type Dashboard, type DashboardItem, useDashboardsStore} from '@/stores/dashboards';
import {useDevicesStore} from '@/stores/devices';
import {useEntityStore} from '@/stores/entities';
import {useGroupsStore} from '@/stores/groups';
import {useRightSideMenuStore} from '@/stores/right-side';
import {createStaleGuard} from '@/stores/staleGuard';
import {useToastStore} from '@/stores/toast';
import {
    getRegistry,
    sendRPC,
    setDeviceComponentSubscription
} from '@/tools/websocket';

import type {DashboardContext} from '@/composables/useDashboardContext';
import type {DetailResolverContext} from '@/composables/useDashboardDetailResolver';
import type {action_t, entity_t} from '@/types';
import type {CardSize, DashboardEntry} from '@/types/dashboard-entry';

// Edit mode, dialogs and detail views load on first use.
const DetailOverlay = defineAsyncComponent(() => import('@/components/cards/DetailOverlay.vue'));
const DetailOverlayShell = defineAsyncComponent(() => import('@/components/cards/DetailOverlayShell.vue'));
const WidgetDetailBody = defineAsyncComponent(() => import('@/components/cards/WidgetDetailBody.vue'));
const DashEditToolbar = defineAsyncComponent(() => import('@/components/dashboard/DashEditToolbar.vue'));
const DashRenameModal = defineAsyncComponent(() => import('@/components/dashboard/DashRenameModal.vue'));
const WidgetConfigPanel = defineAsyncComponent(() => import('@/components/dashboard/WidgetConfigPanel.vue'));
const AddWidgetModal = defineAsyncComponent(() => import('@/components/modals/AddWidgetModal.vue'));

// Card-to-component dispatch lives in composables/useDashboardEntryRenderer.
// Both this page and the add-widget catalog (CardPreview) use the same
// resolver — single source of truth for what renders on the dashboard.

const toast = useToastStore();
const authStore = useAuthStore();
const rpcPermissions = useRpcPermissions();

const modalRefDelete = ref<InstanceType<typeof ConfirmationModal>>();

const route = useRoute('/dash/[id]');
const router = useRouter();
const id = computed(() => route.params.id);

const chartRefreshSignal = ref(0);

const dashboardContext = computed<DashboardContext>(() => {
    const raw = route.query.locationId ?? route.query.siteId;
    const parsed = Number(Array.isArray(raw) ? raw[0] : raw) || null;
    return {locationId: parsed, refreshSignal: chartRefreshSignal};
});
provide(DASHBOARD_CONTEXT_KEY, dashboardContext);

const dashboardsStore = useDashboardsStore();
const loading = computed(() => dashboardsStore.loading);
const error = ref(false);
const hasAttemptedDashboardLoad = ref(false);

// Bento rename — the ⋮ "Edit dashboard" enters layout mode; the toolbar's
// Rename button opens this modal so a bento (incl. the default) can be renamed.
const renameVisible = ref(false);
const renameMounted = useMountOnFirstOpen(renameVisible);
const addWidgetMounted = useMountOnFirstOpen(() => modals.addWidget);
const renameSaving = ref(false);

async function saveRename(name: string): Promise<void> {
    const target = Number(dashboard.value?.id ?? id.value);
    if (!Number.isFinite(target)) return;
    renameSaving.value = true;
    try {
        const updated = await dashboardsStore.update(target, {name});
        if (updated) {
            if (dashboard.value) dashboard.value.name = updated.name ?? name;
            adoptOwnRevision(updated);
            renameVisible.value = false;
        }
    } finally {
        renameSaving.value = false;
    }
}

function refresh() {
    return dashboardsStore.fetchAll();
}

function enterEditMode(): void {
    dashboardEditMode.value = true;
}

const canEditDashboard = computed(() => {
    const dashId = Number(dashboard.value?.id ?? id.value);
    return (
        Number.isFinite(dashId) &&
        authStore.canPerformComponent('dashboards', 'update', dashId)
    );
});

const {
    data: actionsRaw,
    error: actionsError,
    loading: actionsLoading,
    refresh: actionsRefresh
} = useRegistry<action_t[]>('actions', 'rpc');
const actions = computed(() => actionsRaw.value || []);

// Expose to CardPreview consumers (the add-widget catalog previews use
// the same resolver and need the same actions list + entity cache).
provide(ACTIONS_LIST_KEY, actions);

const dashboard = ref<{
    id: number;
    name: string;
    items: any[];
    createdAt?: string;
    updatedAt?: string | null;
    revision: number;
} | null>(null);

// Declared before the immediate:true watch below; syncDashboardFromStore
// clears them when a stale edit session survives navigation between dashboards.
const history = useDashboardHistory();
const gridReflowRequested = ref(false);
const saving = ref(false);
const saveGuard = createStaleGuard();
watch(id, () => {
    saveGuard.bump();
    saving.value = false;
}, {flush: 'sync'});
const bentoGrid = ref<InstanceType<typeof BentoGrid> | null>(null);
let resizeBefore: DashboardLayoutSnapshot | null = null;
const pendingDeletes = new Set<number>();

function hydrateDashboard(record: Dashboard) {
    dashboard.value = {
        id: record.id,
        name: record.name,
        items: record.items.map(mapItem),
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        revision: record.revision
    };
}

// A write answer exactly one revision ahead holds only this page's own write;
// a bigger step includes someone else's change, so the next save must conflict.
function adoptOwnRevision(answer: {revision?: number} | null | undefined) {
    if (dashboard.value && answer?.revision === dashboard.value.revision + 1) {
        dashboard.value.revision = answer.revision;
    }
}

function syncDashboardFromStore() {
    const target = Number(id.value);
    // Non-numeric id (e.g. /dash/analytics without a dashboard id reaching
    // this catch-all route) — bounce back to /dash rather than rendering a
    // dead-end "Dashboard not found".
    if (!Number.isFinite(target)) {
        router.replace(DASHBOARDS_PATH);
        return;
    }

    if (saving.value && dashboard.value?.id === target) return;
    if (dashboardEditMode.value) {
        if (dashboard.value?.id === target) return;
        history.clear();
        pendingDeletes.clear();
        dashboardEditMode.value = false;
    }

    const record = dashboardsStore.dashboards[target];
    if (!record) {
        dashboard.value = null;
        // Only treat a missing id as stale after a list or targeted load.
        if (hasAttemptedDashboardLoad.value && !dashboardsStore.loading) {
            router.replace(DASHBOARDS_PATH);
        }
        return;
    }
    hydrateDashboard(record);
}

watch([id, () => dashboardsStore.dashboards], syncDashboardFromStore, {
    immediate: true
});

const entityStore = useEntityStore();
const {version: entityVersion} = storeToRefs(entityStore);
const groupStore = useGroupsStore();
const deviceStore = useDevicesStore();
const rightSideStore = useRightSideMenuStore();

// Debounced version counter — coalesces rapid entity/device/group updates
// into a single widget grid re-render (500ms window). Prevents per-status-event
// re-computation when many devices update in quick succession.
// Tracks last-seen source versions to skip bumps when nothing relevant changed.
const debouncedVersion = ref(0);
let _dashDebounce: ReturnType<typeof setTimeout> | undefined;
let _chartRefreshTimer: ReturnType<typeof setInterval> | undefined;
let _lastEntityV = entityVersion.value;
let _lastDeviceV = deviceStore.devicesVersion;
let _lastGroupLoading = groupStore.loading;
watch(
    [
        () => entityVersion.value,
        () => deviceStore.devicesVersion,
        () => groupStore.loading
    ],
    ([eV, dV, gL]) => {
        if (
            eV === _lastEntityV &&
            dV === _lastDeviceV &&
            gL === _lastGroupLoading
        )
            return;
        _lastEntityV = eV;
        _lastDeviceV = dV;
        _lastGroupLoading = gL;
        clearTimeout(_dashDebounce);
        _dashDebounce = setTimeout(() => {
            debouncedVersion.value++;
        }, 500);
    },
    {flush: 'post'}
);

const dashboardItems = computed(() => {
    void debouncedVersion.value;
    return (dashboard.value?.items ?? []).slice();
});

// Pre-computed entity metadata cache — avoids repeated store lookups in the template.
// Keyed by entry data ID, stores the resolved entity and its type string.
const entityCache = computed<Map<string, {entity: entity_t; type: string}>>(
    () => {
        void debouncedVersion.value;
        const map = new Map<string, {entity: entity_t; type: string}>();
        const items = dashboard.value?.items;
        if (!items) return map;
        for (const item of items) {
            if (item.type !== 'entity') continue;
            const id = item.data?.id;
            if (!id || map.has(id)) continue;
            const ent = entityStore.entities[id];
            if (ent) map.set(id, {entity: ent, type: ent.type});
        }
        return map;
    }
);

provide(ENTITY_CACHE_KEY, entityCache);

// Widget data contract: tell the backend which device components this
// dashboard shows, so it streams live values (incl. power/consumption) for
// exactly these devices and components. Debounced + auto-restored on reconnect
// inside setDeviceComponentSubscription.
watch(
    entityCache,
    (cache) => {
        const entities = Array.from(cache.values(), (c) => c.entity);
        setDeviceComponentSubscription(unionToSub(unionComponents(entities)));
    },
    {immediate: true}
);

// Scale page size to screen: ~2x visible grid capacity so first scroll is instant,
// but don't over-allocate on small screens like Wall Display X2i (1440×720).
const pageSize = Math.max(
    12,
    Math.min(
        75,
        Math.floor((window.innerWidth * window.innerHeight) / (200 * 200))
    )
);

const {
    items,
    page,
    totalPages,
    loading: scrollLoading,
    loadItems
} = useInfiniteScroll(dashboardItems, pageSize);
const selected = ref<number>(-1);

// Detail overlay state (entity tiles)
const detailEntity = ref<entity_t | null>(null);
const detailSize = ref<CardSize>('1x1');
const detailVisible = ref(false);
const detailEntryIndex = ref(-1);

// Detail overlay state (ui_widget tiles) — same shell, widget body.
const widgetDetail = ref<{entry: DashboardEntry; title: string} | null>(null);
const widgetDetailVisible = ref(false);

watch(
    () => rightSideStore.inspectorComponent,
    (comp) => {
        if (!comp) selected.value = -1;
    }
);

const editMode = dashboardEditMode;
const selectedCards = ref(new Set<number>());

function deleteEntry(index: number) {
    if (!modalRefDelete.value || !dashboard.value) return;
    const dash = dashboard.value;
    const entry = dash.items[index];

    modalRefDelete.value?.storeAction(async () => {
        history.execute({
            type: 'delete',
            label: 'Delete card',
            redo: () => {
                // Find by identity — index may be stale if items were reordered
                // between the delete click and the modal confirmation.
                const idx = dash.items.indexOf(entry);
                if (idx !== -1) {
                    dash.items.splice(idx, 1);
                    if (entry.id != null) pendingDeletes.add(entry.id);
                }
            },
            undo: () => {
                // Re-insert as close to the original position as possible.
                const insertAt = Math.min(index, dash.items.length);
                dash.items.splice(insertAt, 0, entry);
                if (entry.id != null) pendingDeletes.delete(entry.id);
            }
        });
    });
}

// Phase 2 wire format: {kind, refId, subItem?}. Backend returns the updated
// Dashboard — we use the last item from it instead of a second fetch.
async function addSimpleWidget(
    dashId: number,
    typeKey: 'action' | 'group' | 'location' | 'tag' | 'ui_widget',
    item: {data: any},
    order: number
): Promise<DashboardEntry> {
    const rpc = getRegistry('ui').addItem;
    const size =
        typeKey === 'ui_widget'
            ? defaultSizeForWidget(item.data?.id)
            : '1x1';

    const refId = typeKey === 'ui_widget' ? 0 : Number(item.data.id) || 0;
    const fields: Record<string, unknown> = {
        dashboardId: dashId,
        kind: typeKey === 'ui_widget' ? 'widget' : typeKey,
        order,
        size
    };
    if (typeKey === 'ui_widget') {
        if (item.data?.id) {
            const {id, ...config} = item.data;
            fields.widgetKind = id;
            if (Object.keys(config).length > 0) fields.widgetConfig = config;
        }
    } else if (typeKey === 'action') {
        fields.actionId = refId;
    } else if (typeKey === 'group') {
        fields.groupId = refId;
    } else if (typeKey === 'location') {
        fields.locationId = refId;
    } else if (typeKey === 'tag') {
        fields.tagId = refId;
    }

    const updated = (await rpc('dashboards', fields as never)) as
        | {items?: DashboardItem[]; revision?: number}
        | undefined;
    adoptOwnRevision(updated);

    const last = updated?.items?.[updated.items.length - 1];
    if (last) return mapItem(last);

    const entryType: DashboardEntry['type'] =
        typeKey === 'ui_widget' ? 'ui_widget' : typeKey;
    return {
        type: entryType,
        size: size as CardSize,
        data: typeKey === 'ui_widget'
            ? item.data
            : typeKey === 'action'
              ? {id: String(refId), subId: null}
              : {id: refId, subId: null}
    };
}

async function addEntityWidgets(
    dashId: number,
    ids: string[],
    sizes?: Record<string, string>
): Promise<DashboardEntry[]> {
    const rpc = getRegistry('ui').addItem;
    const added: DashboardEntry[] = [];
    // Local counter — dashboard.value.items doesn't update between iterations.
    let order = dashboard.value!.items.length;
    for (const fullId of ids) {
        const entity = entityStore.entities[fullId];
        const source = entity?.source;
        const device = source ? deviceStore.devices[source] : undefined;
        if (!device) {
            toast.error(`Device for "${fullId}" not found`);
            continue;
        }
        const size = sizes?.[fullId] ?? '1x1';
        const updated = (await rpc('dashboards', {
            dashboardId: dashId,
            kind: 'entity',
            deviceId: device.id,
            entitySubId: fullId,
            order: order++,
            size
        })) as {items?: DashboardItem[]; revision?: number} | undefined;
        adoptOwnRevision(updated);
        // Pick the just-added (last) item so entry carries its persisted id.
        const last = updated?.items?.[updated.items.length - 1];
        if (last) {
            added.push(mapItem(last));
        } else {
            added.push({
                type: 'entity',
                size: size as CardSize,
                data: {id: fullId, device: device.id}
            });
        }
    }
    return added;
}

async function widgetAdded(item: {
    type: 'entities' | 'group' | 'location' | 'tag' | 'action' | 'ui_widget';
    data: any;
}) {
    modals.addWidget = false;
    if (!dashboard.value) return;

    const dashId = dashboard.value.id;
    let newItems: any[];

    if (item.type === 'entities') {
        newItems = await addEntityWidgets(
            dashId,
            [...item.data.ids],
            item.data.sizes
        );
    } else {
        const newItem = await addSimpleWidget(
            dashId,
            item.type,
            item,
            dashboard.value.items.length
        );
        newItems = [newItem];
    }

    // Push new items directly to preserve any unsaved drag-reorder state in
    // edit mode. A full refresh() would re-fetch the server's order and wipe
    // the user's in-progress rearrangement.
    dashboard.value.items.push(...newItems);
    loadItems();
}

function entityClicked(index: number, entity: entity_t) {
    selected.value = index;
    detailEntity.value = entity;
    detailEntryIndex.value = index;
    detailSize.value =
        (dashboard.value?.items[index]?.size as CardSize) || '1x1';
    detailVisible.value = true;
}

function closeDetail() {
    detailVisible.value = false;
}

function clearDetail() {
    detailEntity.value = null;
    detailEntryIndex.value = -1;
}

// Backend requires itemId>=1; the loose `==null` check let 0/NaN through
// and surfaced as a confusing Sql error. Validate at the boundary.
function isPersistedId(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

async function updateDetailSize(newSize: CardSize) {
    if (saving.value || bentoGrid.value?.isInteracting()) return;
    const current = dashboard.value;
    const entry = current?.items[detailEntryIndex.value];
    if (!current || !entry || entry.size === newSize) return;
    const dashboardId = current.id;
    if (!isPersistedId(dashboardId)) return;
    if (!isPersistedId(entry.id)) {
        toast.error("Widget hasn't been saved yet — try again in a moment");
        return;
    }
    const before = snapshotDashboardLayout(current.items);
    const prevSize = entry.size as CardSize;
    detailSize.value = newSize;
    resizeEntry(detailEntryIndex.value, newSize);
    saving.value = true;
    const token = saveGuard.bump();
    try {
        const persisted = await persistDashboardItems(token);
        if (saveGuard.isStale(token)) return;
        if (!persisted) {
            restoreDashboardLayout(before);
            gridReflowRequested.value = false;
            detailSize.value = prevSize;
            history.clear();
        }
    } finally {
        if (!saveGuard.isStale(token)) saving.value = false;
    }
}

// Entity behind an entry, when it is an entity tile — drives the size rule
// (battery tiles cap at 2x1). Other entry kinds have no single entity.
function entityForEntry(entry: DashboardEntry): entity_t | undefined {
    if (entry.type !== 'entity') return undefined;
    return entityStore.entities[entry.data?.id];
}

function cycleEntrySize(index: number) {
    const entry = dashboard.value?.items[index];
    if (!entry) return;
    resizeEntry(index, nextSizeForEntity(entry.size || '1x1', entityForEntry(entry)));
}

function resizeEntry(index: number, newSize: CardSize) {
    if (!dashboard.value) return;
    resizeDashboardEntry({
        items: dashboard.value.items,
        index,
        size: newSize,
        history,
        onReflow: (requested) => {gridReflowRequested.value = requested;}
    });
}

function beginGridResize() {
    resizeBefore = snapshotDashboardLayout(dashboard.value?.items ?? []);
}

function endGridResize(result: GridResizeResult) {
    const before = resizeBefore;
    resizeBefore = null;
    if (!before || !dashboard.value) return;
    if (result.cancelled) {
        restoreDashboardLayout(before);
        gridReflowRequested.value = false;
        return;
    }
    recordDashboardResize({
        before, items: dashboard.value.items, ...result, history,
        onReflow: (requested) => {gridReflowRequested.value = requested;}
    });
}

function sizesForEntry(entry: DashboardEntry): CardSize[] {
    if (entry.type === 'ui_widget') return allowedSizesForWidget(entry.data.id);
    const entity = entityForEntry(entry);
    return entity ? allowedSizesForEntity(entity) : WIDGET_SIZES.map(({value}) => value);
}

function syncLayout(moves: GridMove[]) {
    gridReflowRequested.value = false;
    for (const move of moves) {
        const entry = dashboard.value?.items.find((item: DashboardEntry, index: number) => String(item.id ?? index) === move.id);
        if (!entry) continue;
        entry.gridX = move.x;
        entry.gridY = move.y;
    }
}

const gridLayout = computed(() => (items.value as DashboardEntry[]).map((entry, index) => ({
    id: String(entry.id ?? index),
    x: entry.gridX ?? undefined,
    y: entry.gridY ?? undefined,
    allowedSizes: sizesForEntry(entry),
    ...footprintFor(entry.size)
})));

// GridStack reports every card whose placement changed after a drag. Applying
// them through the history keeps undo/redo working the same as add and resize.
function applyLayoutChange(moves: GridMove[]) {
    if (!dashboard.value || !moves.length) return;
    const arr = dashboard.value.items as DashboardEntry[];
    const targets = moves
        .map((move) => ({
            move,
            entry: arr.find((it) => String(it.id) === move.id)
        }))
        .filter((t): t is {move: GridMove; entry: DashboardEntry} => !!t.entry);
    if (!targets.length) return;

    const before = targets.map((t) => ({
        entry: t.entry,
        gridX: t.entry.gridX ?? null,
        gridY: t.entry.gridY ?? null
    }));
    // Nothing actually moved — GridStack also fires on its own reflow.
    if (
        before.every(
            (b, i) =>
                b.gridX === targets[i].move.x && b.gridY === targets[i].move.y
        )
    )
        return;

    history.execute({
        type: 'move',
        label: targets.length > 1 ? 'Move cards' : 'Move card',
        redo: () => {
            for (const {move, entry} of targets) {
                entry.gridX = move.x;
                entry.gridY = move.y;
            }
        },
        undo: () => {
            for (const b of before) {
                b.entry.gridX = b.gridX;
                b.entry.gridY = b.gridY;
            }
        }
    });
}

function cancelEdit() {
    history.clear();
    pendingDeletes.clear();
    dashboardEditMode.value = false;
    void refresh();
    loadItems();
}

async function persistDashboardItems(token: number): Promise<boolean> {
    await nextTick();
    if (saveGuard.isStale(token)) return false;
    const current = dashboard.value;
    if (!current) return false;
    const updated = await dashboardsStore.setItems({
        dashboardId: current.id,
        items: current.items.map(unmapItem),
        expectedRevision: current.revision
    });
    if (updated === 'conflict' && !saveGuard.isStale(token)) {
        showReloadedDashboard(current.id);
    }
    if (!updated || updated === 'conflict' || saveGuard.isStale(token)) return false;
    hydrateDashboard(updated);
    pendingDeletes.clear();
    history.clear();
    return true;
}

// Someone else's change won: drop local edits and show what the server holds.
function showReloadedDashboard(dashboardId: number) {
    history.clear();
    pendingDeletes.clear();
    dashboardEditMode.value = false;
    const record = dashboardsStore.dashboards[dashboardId];
    if (record) hydrateDashboard(record);
}

async function saveEdit() {
    if (saving.value) return;
    if (bentoGrid.value?.isInteracting()) {
        toast.info('Finish moving or resizing the card before saving.');
        return;
    }
    saving.value = true;
    const token = saveGuard.bump();
    try {
        if (!await persistDashboardItems(token) || saveGuard.isStale(token)) return;
        dashboardEditMode.value = false;
    } finally {
        if (!saveGuard.isStale(token)) saving.value = false;
    }
}

// ── Widget configure panel ──
const configuringIndex = ref<number | null>(null);
const configuringConfig = ref<Record<string, any> | null>(null);
const configuringSize = ref<CardSize>('1x1');

function openConfigure(index: number) {
    const entry = dashboard.value?.items[index];
    if (!entry || entry.type !== 'ui_widget') return;
    configuringIndex.value = index;
    configuringConfig.value = {...entry.data};
    configuringSize.value = entry.size;
}

function closeConfigure() {
    configuringIndex.value = null;
    configuringConfig.value = null;
}

async function saveWidgetConfig(payload: {
    config: Record<string, unknown>;
    size: CardSize;
}) {
    if (saving.value) return;
    const index = configuringIndex.value;
    if (index === null || !dashboard.value) return;
    const entry = dashboard.value.items[index];
    if (!entry) return;

    const before = snapshotDashboardLayout(dashboard.value.items);
    const prev = {data: {...entry.data}, size: entry.size};
    entry.data = {...payload.config};
    entry.size = payload.size;
    gridReflowRequested.value = payload.size !== prev.size;
    saving.value = true;
    const token = saveGuard.bump();
    try {
        const persisted = await persistDashboardItems(token);
        if (saveGuard.isStale(token)) return;
        if (persisted) {
            closeConfigure();
        } else {
            entry.data = prev.data;
            restoreDashboardLayout(before);
            gridReflowRequested.value = false;
        }
    } finally {
        if (!saveGuard.isStale(token)) saving.value = false;
    }
}

function actionClicked(index: number, actionID: string) {
    selected.value = index;
    rightSideStore.showInspector(ActionBoard, {actionID});
}

// Same inspector call the devices page uses for a card click.
function deviceClicked(index: number, shellyID: string) {
    selected.value = index;
    rightSideStore.showInspector(DeviceBoard, {shellyID});
}

function gotoGroup(id: number) {
    router.push(`/organize/groups?preview=${id}`);
}

function gotoLocation(id: number) {
    router.push(`/organize/locations?preview=${id}`);
}

function gotoTag(id: number) {
    router.push(`/organize/tags?preview=${id}`);
}

function openWidgetDetail(entry: DashboardEntry, title: string) {
    widgetDetail.value = {entry, title};
    widgetDetailVisible.value = true;
}

function closeWidgetDetail() {
    widgetDetailVisible.value = false;
}

function clearWidgetDetail() {
    widgetDetail.value = null;
}

// Context for the click-detail resolver — the same lookups the render path
// uses, plus device presence (the inspector needs a loaded device record).
function detailResolverCtx(): DetailResolverContext {
    return {
        entityCache: entityCache.value,
        rawEntity: (entityId) => entityStore.entities[entityId],
        group: (groupId) => groupStore.groups[groupId],
        action: (actionId) => actions.value.find((a) => a.id === actionId),
        deviceExternalId: (deviceId) => deviceStore.idToShellyMap.get(deviceId),
        device: (shellyID) => deviceStore.devices[shellyID]
    };
}

/** One resolver-driven entry point for every card click (open-detail and
 *  open-preview both land here) — replaces the old per-type whitelists. */
function openEntryDetail(entry: DashboardEntry, index: number) {
    if (editMode.value) return;
    const detail = resolveDashboardDetail(entry, detailResolverCtx());
    if (!detail) return;
    switch (detail.kind) {
        case 'entity':
            entityClicked(index, detail.entity);
            return;
        case 'action':
            actionClicked(index, detail.actionId);
            return;
        case 'device':
            deviceClicked(index, detail.deviceId);
            return;
        case 'group':
            gotoGroup(detail.groupId);
            return;
        case 'location':
            gotoLocation(detail.locationId);
            return;
        case 'tag':
            gotoTag(detail.tagId);
            return;
        case 'widget':
            openWidgetDetail(entry, detail.title);
            return;
    }
}

const unregShortcuts: Array<() => void> = [];

onMounted(() => {
    unregShortcuts.push(
        registerShortcut({
            id: 'dashboard.undo',
            description: 'Undo',
            section: 'Dashboard edit',
            when: () => editMode.value && !saving.value,
            handler: (e) => {
                e.preventDefault();
                history.undo();
            }
        }),
        registerShortcut({
            id: 'dashboard.redo',
            description: 'Redo',
            section: 'Dashboard edit',
            when: () => editMode.value && !saving.value,
            handler: (e) => {
                e.preventDefault();
                history.redo();
            }
        })
    );
    if (Object.keys(dashboardsStore.dashboards).length === 0) {
        void dashboardsStore.fetchAll().finally(() => {
            hasAttemptedDashboardLoad.value = true;
            syncDashboardFromStore();
        });
    } else {
        const target = Number(id.value);
        if (!Number.isFinite(target)) return;
        if (dashboardsStore.dashboards[target]) {
            hasAttemptedDashboardLoad.value = true;
            void dashboardsStore.fetchOne(target);
        } else {
            void dashboardsStore.fetchOne(target).finally(() => {
                hasAttemptedDashboardLoad.value = true;
                syncDashboardFromStore();
            });
        }
    }
    _chartRefreshTimer = setInterval(
        () => {
            if (document.visibilityState === 'visible')
                chartRefreshSignal.value++;
        },
        5 * 60 * 1000
    );
});
onUnmounted(() => {
    saveGuard.bump();
    for (const u of unregShortcuts) u();
    clearInterval(_chartRefreshTimer);
    clearTimeout(_dashDebounce);
    dashboardEditMode.value = false;
    detailVisible.value = false;
    detailEntity.value = null;
    widgetDetailVisible.value = false;
    widgetDetail.value = null;
    rightSideStore.clearInspector();
    chrome.clear();
    // Drop this dashboard's scoped component subscription.
    setDeviceComponentSubscription(null);
});

const chrome = useDashboardChromeStore();
const canCreateDashboard = computed(() =>
    authStore.hasComponentPermission('dashboards', 'create')
);
const isDefaultDash = computed(() =>
    Boolean(dashboardsStore.dashboards[Number(id.value)]?.isDefault)
);

async function setAsDefault(): Promise<void> {
    const dashId = Number(id.value);
    if (Number.isFinite(dashId)) await dashboardsStore.setDefault(dashId);
}

// Duplicate copies the layout into a fresh classic dashboard, then opens it.
async function duplicateDashboard(): Promise<void> {
    const dash = dashboard.value;
    if (!dash) return;
    const copy = await dashboardsStore.clone(dash.id, `${dash.name} copy`);
    if (copy) router.push({name: '/dash/[id]', params: {id: copy.id}});
}

watchEffect(() => {
    chrome.register({
        kind: 'bento',
        onEdit: enterEditMode,
        onSetDefault: () => void setAsDefault(),
        onDuplicate: canCreateDashboard.value
            ? () => void duplicateDashboard()
            : undefined,
        canEdit: canEditDashboard.value,
        canShare: rpcPermissions.canCall('assignment.create'),
        isDefault: isDefaultDash.value,
        loading: loading.value
    });
});
</script>

<style scoped>
/* Breadcrumb + Share button on one row, right-aligned button. */
.dash-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
}
.dash-shared {
    margin: var(--space-3) 0;
}
/* Read-only fallback shown in the EmptyBlock action slot. */
.dash-empty-readonly {
    margin: 0;
    font-size: var(--type-body);
    color: var(--color-warning-text);
}

/* ── Broken/missing widget placeholder ── */
.dash-broken {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: var(--gap-xs);
    padding: var(--gap-sm);
}
.dash-broken__icon { font-size: var(--type-subheading); color: var(--color-warning-text); }
.dash-broken__text { font-size: var(--type-body); font-weight: 600; color: var(--color-text-secondary); text-align: center; }
.dash-broken__hint { font-size: var(--type-body); font-family: var(--font-mono); color: var(--color-text-quaternary); }
.dash-loading { display: flex; flex-direction: column; justify-content: center; height: 100%; padding: var(--gap-sm); }

/* ── Add Card placeholder cell (edit mode) ── */
.ec-add-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    border: 2px dashed rgba(var(--color-primary-rgb), 0.35);
    border-radius: var(--radius-lg);
    background: rgba(var(--color-primary-rgb), 0.06);
    color: rgba(var(--color-primary-rgb), 0.7);
    font-size: var(--type-body);
    font-weight: 600;
    cursor: pointer;
    transition:
        background 0.2s,
        border-color 0.2s,
        color 0.2s;
}
.ec-add-card i {
    font-size: var(--type-subheading);
}
.ec-add-card:hover {
    background: rgba(var(--color-primary-rgb), 0.12);
    border-color: rgba(var(--color-primary-rgb), 0.6);
    color: var(--color-primary-text);
}
.ec-add-card:active {
    transform: scale(0.97);
}
</style>
