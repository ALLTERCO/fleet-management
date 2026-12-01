<template>
    <CardShell
        type="ui_widget"
        name="Site Grid"
        icon="fas fa-grip"
        :size="size"
        :edit-mode="editMode"
        @delete="$emit('delete')"
        @resize="(s: any) => $emit('resize', s)"
        @move="(d: any) => $emit('move', d)"
        @drag-start="(e: DragEvent) => $emit('drag-start', e)"
        @drag-end="(e: DragEvent) => $emit('drag-end', e)"
        @drag-over="(e: DragEvent) => $emit('drag-over', e)"
        @drag-leave="(e: DragEvent) => $emit('drag-leave', e)"
        @drop="(e: DragEvent) => $emit('drop', e)"
    >
        <div class="sg">
            <div v-if="!sites.length" class="sg-empty">No sites configured</div>
            <div v-else class="sg-grid">
                <div
                    v-for="site in sites"
                    :key="site.id"
                    class="sg-tile"
                    :class="[statusClass(site), config.drilldownDashId && site.id ? 'sg-tile--clickable' : '']"
                    @click="onTileClick(site.id)"
                >
                    <div class="sg-tile-header">
                        <span class="sg-dot" :class="dotClass(site)" />
                        <span class="sg-name" :title="site.name">{{ site.name }}</span>
                    </div>
                    <div class="sg-metric">{{ metricLabel(site) }}</div>
                    <div class="sg-footer">
                        <span>{{ onlineLabel(site) }} online</span>
                        <span v-if="site.stats && site.stats.alerts > 0" class="sg-alert-badge">{{ site.stats.alerts }} !</span>
                    </div>
                </div>
            </div>
        </div>
    </CardShell>
</template>

<script setup lang="ts">
import {computed} from 'vue';
import {useRouter} from 'vue-router';

import {useLocationDeviceScope} from '@/composables/useLocationDeviceScope';
import {useSiteLocations} from '@/composables/useSiteLocations';
import {formatPower, metricText} from '@/helpers/powerMetrics';
import {useDevicesStore} from '@/stores/devices';
import {extractDevicePower} from '@/stores/energyDashboard';
import {useEntityStore} from '@/stores/entities';

import CardShell from './CardShell.vue';

export interface SiteGridWidgetConfig {
    id: 'site_grid_widget';
    locationIds?: number[];
    metric: 'power' | 'devices' | 'alerts';
    drilldownDashId?: number;
}

const props = withDefaults(
    defineProps<{
        config: SiteGridWidgetConfig;
        size?: '1x1' | '2x1' | '2x2';
        editMode?: boolean;
    }>(),
    {size: '2x2', editMode: false}
);

defineEmits<{
    delete: [];
    resize: [size: '1x1' | '2x1' | '2x2'];
    move: [direction: number];
    'drag-start': [e: DragEvent];
    'drag-end': [e: DragEvent];
    'drag-over': [e: DragEvent];
    'drag-leave': [e: DragEvent];
    drop: [e: DragEvent];
}>();

const devicesStore = useDevicesStore();
const entityStore = useEntityStore();
const router = useRouter();

const siteLocations = useSiteLocations(
    computed(() => props.config.locationIds)
);

const {deviceIdsByRoot, allDeviceIds, status: scopeStatus} = useLocationDeviceScope(
    computed(() => siteLocations.value.map((loc) => loc.id))
);

function onTileClick(locationId: number) {
    if (!props.config.drilldownDashId || props.editMode || !locationId) return;
    router.push({
        name: '/dash/[id]',
        params: {id: props.config.drilldownDashId},
        query: {locationId: String(locationId)}
    });
}

function devicePower(shellyId: string): number {
    return extractDevicePower(devicesStore.devices[shellyId]?.status);
}

// Build alert count per shellyId once — O(entities) instead of O(devices × entities)
const alertsByShelly = computed<Map<string, number>>(() => {
    const m = new Map<string, number>();
    for (const e of Object.values(entityStore.entities) as any[]) {
        const active =
            (e.type === 'flood' &&
                (e.status?.alarm === true || e.status?.flood === true)) ||
            (e.type === 'smoke' && e.status?.alarm === true);
        if (active) m.set(e.source, (m.get(e.source) ?? 0) + 1);
    }
    return m;
});

// Placeholder for a value that is not known yet.
const UNKNOWN = '—';

// Assignments are the one membership source; stats stay unknown until the
// whole scope loaded, so a pending or failed read never shows as 0.
function tileStats(deviceIds: string[]) {
    // Before the first device list, online and power are unknown, not 0.
    const loaded = devicesStore.initialLoadComplete;
    const onlineCount = loaded
        ? deviceIds.filter((sid) => devicesStore.devices[sid]?.online).length
        : null;
    const alerts = deviceIds.reduce(
        (s, sid) => s + (alertsByShelly.value.get(sid) ?? 0),
        0
    );
    const powerW = loaded
        ? deviceIds.reduce((s, sid) => s + devicePower(sid), 0)
        : null;
    return {totalCount: deviceIds.length, onlineCount, alerts, powerW};
}

// Devices outside every site root; known only once the scope and the device
// list loaded, and only for the unfiltered fleet-wide grid.
const noSiteDeviceIds = computed<string[]>(() => {
    if (props.config.locationIds?.length) return [];
    if (scopeStatus.value !== 'complete') return [];
    if (!devicesStore.initialLoadComplete) return [];
    const inSite = new Set(allDeviceIds.value);
    return Object.keys(devicesStore.devices).filter((sid) => !inSite.has(sid));
});

const sites = computed(() => {
    const complete = scopeStatus.value === 'complete';
    const tiles = siteLocations.value.map((loc) => ({
        id: loc.id,
        name: loc.name,
        stats: complete ? tileStats(deviceIdsByRoot.value[loc.id] ?? []) : null
    }));
    // Id 0 is never a location id; the No site tile has no drilldown.
    if (noSiteDeviceIds.value.length)
        tiles.push({id: 0, name: 'No site', stats: tileStats(noSiteDeviceIds.value)});
    return tiles;
});

type Site = (typeof sites.value)[number];

// Unknown stays neutral: no tint, grey dot.
function statusClass({stats}: Site) {
    if (!stats) return '';
    if (stats.alerts > 0) return 'sg-tile--critical';
    if (stats.onlineCount === null) return '';
    if (stats.onlineCount < stats.totalCount) return 'sg-tile--warn';
    return 'sg-tile--ok';
}

function dotClass({stats}: Site) {
    if (!stats) return 'sg-dot--grey';
    if (stats.alerts > 0) return 'sg-dot--red';
    if (stats.onlineCount === null) return 'sg-dot--grey';
    if (stats.onlineCount < stats.totalCount) return 'sg-dot--amber';
    if (stats.totalCount === 0) return 'sg-dot--grey';
    return 'sg-dot--green';
}

function onlineLabel({stats}: Site): string {
    if (!stats) return UNKNOWN;
    return `${stats.onlineCount ?? UNKNOWN}/${stats.totalCount}`;
}

function metricLabel({stats}: Site): string {
    if (!stats) return UNKNOWN;
    const m = props.config.metric;
    if (m === 'power') {
        return metricText(formatPower(stats.powerW));
    }
    if (m === 'alerts')
        return `${stats.alerts} alert${stats.alerts !== 1 ? 's' : ''}`;
    return `${stats.totalCount} device${stats.totalCount !== 1 ? 's' : ''}`;
}
</script>

<style scoped>
.sg {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
}

.sg-empty {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--color-text-tertiary);
    font-size: var(--type-body);
}

.sg-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: var(--space-2);
    padding: var(--space-2);
    overflow: auto;
    min-height: 0;
}

.sg-tile {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-surface-1);
    border: 1px solid var(--color-border-default);
    min-width: 0;
}

/* Health tints the tile from the status ramp, not the outcome ramp. */
.sg-tile--critical {
    border-color: rgba(var(--color-status-off-rgb), 0.4);
    background: rgba(var(--color-status-off-rgb), 0.08);
}

.sg-tile--warn {
    border-color: rgba(var(--color-status-warn-rgb), 0.4);
    background: rgba(var(--color-status-warn-rgb), 0.07);
}

.sg-tile--clickable {
    cursor: pointer;
    transition: border-color var(--duration-normal);
}

.sg-tile--clickable:hover {
    border-color: var(--color-border-strong);
}

.sg-tile-header {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    min-width: 0;
}

.sg-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
}

.sg-dot--green  { background: var(--color-status-on); }
.sg-dot--amber  { background: var(--color-status-warn); }
.sg-dot--red    { background: var(--color-status-red); }
.sg-dot--grey   { background: var(--color-text-disabled); }

/* Site name is the label; the metric below is the value that carries weight. */
.sg-name {
    font-size: var(--type-caption);
    font-weight: var(--font-semibold);
    color: var(--color-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.sg-metric {
    font-size: var(--type-subheading);
    font-weight: var(--font-bold);
    color: var(--color-text-primary);
    letter-spacing: var(--tracking-tight);
    line-height: 1;
    font-variant-numeric: tabular-nums;
}

.sg-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-1);
    font-size: var(--type-caption);
    color: var(--color-text-tertiary);
    font-variant-numeric: tabular-nums;
}

.sg-alert-badge {
    background: rgba(var(--color-status-off-rgb), 0.85);
    color: var(--color-text-primary);
    border-radius: var(--radius-xs);
    padding: 0 var(--space-1);
    font-size: var(--type-caption);
    font-weight: var(--font-bold);
}
</style>
