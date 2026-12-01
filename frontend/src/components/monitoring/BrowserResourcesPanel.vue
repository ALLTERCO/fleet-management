<template>
    <BasicBlock darker>
        <div class="flex flex-col gap-[var(--gap-sm)]">
            <MonitoringSectionHeader title="Current browser" :description="identity" />
            <p>Measurements from this tab only. Shared server CPU and memory are shown separately below.</p>
            <template v-if="snapshot.enabled">
                <p>Since {{ startedAt }}. Background tabs are listed separately. Slow events and long tasks are not CPU percentages or proof of a bug.</p>
                <div class="overflow-auto">
                    <DataList :rows="rows" :columns="columns" row-key="key" empty-message="Waiting for browser measurements" />
                </div>
                <p>Transfer bytes cover browser resource requests, not WebSocket traffic. A zero can mean cache use or restricted timing information.</p>
                <div class="flex items-center gap-[var(--gap-sm)]">
                    <StatCard label="Browser memory estimate" :value="memoryLabel" />
                    <Button
                        v-if="snapshot.memory.status !== 'unsupported'"
                        type="blue-hollow"
                        :disabled="snapshot.memory.status === 'pending'"
                        @click="emit('sample-memory')"
                    >Sample memory</Button>
                </div>
                <p>Memory is optional and browser-dependent. It estimates this page, not a component or the server. {{ memoryAge }}</p>
            </template>
            <p v-else>Enable Medium or Full monitoring to collect browser measurements.</p>
        </div>
    </BasicBlock>
    <BasicBlock darker>
        <div class="flex flex-col gap-[var(--gap-sm)]">
            <MonitoringSectionHeader title="Connected browsers" description="Latest reports for this organization on this server" />
            <p>Each row belongs to one tab and feature group. Tabs set to Medium or Full report about every 30 seconds. Browser identity is reported by the tab; closed tabs disappear.</p>
            <p v-if="sharingError" role="alert">{{ sharingError }}</p>
            <p v-else-if="!shared" role="status">Loading browser reports...</p>
            <template v-else-if="shared.enabled">
                <p>{{ shared.total }} reporting tabs. <span v-if="shared.truncated">Results are limited to {{ shared.reports.length }} tabs.</span></p>
                <div class="overflow-auto">
                    <DataList :rows="sharedRows" :columns="sharedColumns" row-key="key" empty-message="No browser reports received yet" />
                </div>
                <p>Age is time since the server received a report. Feature totals cover each tab's collection period. Memory covers the whole tab, so it is shown once per tab.</p>
            </template>
            <p v-else>Browser report collection is off on this server. Set monitoring to Medium or Full to collect reports.</p>
        </div>
    </BasicBlock>
</template>

<script setup lang="ts">
import {computed} from 'vue';

import BasicBlock from '@/components/core/BasicBlock.vue';
import Button from '@/components/core/Button.vue';
import DataList, {type DataColumn} from '@/components/core/DataList.vue';
import {formatBrowserUiIdentity} from '@/helpers/browserUiIdentity';
import {formatBytes, formatMs, formatTimeOfDay} from '@/helpers/format';

import MonitoringSectionHeader from './MonitoringSectionHeader.vue';
import StatCard from './StatCard.vue';

import type {BrowserResourcePage, SystemBrowserResourcesResponse} from '@api/system';
import type {BrowserResourceSnapshot} from '@/tools/browserResources';

const props = defineProps<{identity: string; snapshot: BrowserResourceSnapshot; shared?: SystemBrowserResourcesResponse | null; sharingError?: string}>();
const emit = defineEmits<{'sample-memory': []}>();
const snapshot = computed(() => props.snapshot);
const startedAt = computed(() => snapshot.value.startedAt === null ? 'not started' : formatTimeOfDay(snapshot.value.startedAt));
function measureCells(availability: BrowserResourceSnapshot['availability'], row: BrowserResourcePage) {
    return {
        observed: `${(row.observedMs / 1000).toFixed(1)} s`,
        loads: row.navigations === undefined ? 'Unavailable' : `${row.navigations} / ${row.navigationP75Ms === undefined ? '-' : formatMs(row.navigationP75Ms)} / ${formatMs(row.navigationMaxMs ?? 0)}`,
        resources: availability.resource === 'active' ? `${row.resources} / ${formatBytes(row.transferBytes)}` : 'Unavailable',
        longTasks: availability.longtask === 'active' ? `${row.longTasks} / ${formatMs(row.longTaskMs)}` : 'Unavailable',
        events: availability.event === 'active' ? `${row.slowEvents} / ${formatMs(row.slowEventMaxMs)}` : 'Unavailable'
    };
}
function formatMemory(sample: BrowserResourceSnapshot['memory']): string {
    if (sample.status === 'measured' && sample.bytes !== undefined) return formatBytes(sample.bytes);
    return {unsupported: 'Unavailable', idle: 'Not sampled', pending: 'Measuring', failed: 'Measurement failed', measured: 'Unavailable'}[sample.status];
}
const rows = computed(() => snapshot.value.pages.map((row) => ({
    key: `${row.page}:${row.visibility}`,
    page: row.page,
    visibility: row.visibility,
    ...measureCells(snapshot.value.availability, row)
})));
type Row = typeof rows.value[number];
const columns: DataColumn<Row>[] = [
    {key: 'page', label: 'Feature group', role: 'primary'},
    {key: 'visibility', label: 'Tab state'},
    {key: 'observed', label: 'Observed'},
    {key: 'loads', label: 'Page loads / p75 / slowest'},
    {key: 'resources', label: 'Resources / bytes'},
    {key: 'longTasks', label: 'Long tasks / total'},
    {key: 'events', label: 'Slow events / max'}
];
const memoryLabel = computed(() => formatMemory(snapshot.value.memory));
const memoryAge = computed(() => snapshot.value.memory.measuredAt === undefined ? '' : `Sampled at ${formatTimeOfDay(snapshot.value.memory.measuredAt)}.`);
const sharedRows = computed(() => (props.shared?.reports ?? []).flatMap((report) => {
    const tab = {
        ui: formatBrowserUiIdentity(report.snapshot.ui),
        tab: report.connectionId.slice(0, 8),
        age: `${Math.max(0, ((props.shared?.collectedAt ?? report.receivedAt) - report.receivedAt) / 1000).toFixed(0)} s`,
        memory: formatMemory(report.snapshot.memory)
    };
    if (report.snapshot.pages.length === 0) return [{...tab, key: report.connectionId, page: 'No feature data yet', visibility: '', observed: '', loads: '', resources: '', longTasks: '', events: ''}];
    return report.snapshot.pages.map((row, index) => ({
        ...tab,
        key: `${report.connectionId}:${row.page}:${row.visibility}`,
        page: row.page,
        visibility: row.visibility,
        ...measureCells(report.snapshot.availability, row),
        memory: index === 0 ? tab.memory : 'Same tab'
    }));
}));
type SharedRow = typeof sharedRows.value[number];
const sharedColumns: DataColumn<SharedRow>[] = [
    {key: 'ui', label: 'UI', role: 'primary'},
    {key: 'tab', label: 'Tab'},
    {key: 'page', label: 'Feature'},
    {key: 'visibility', label: 'State'},
    {key: 'age', label: 'Report age'},
    {key: 'observed', label: 'Observed'},
    {key: 'loads', label: 'Page loads / p75 / slowest'},
    {key: 'resources', label: 'Resources / bytes'},
    {key: 'longTasks', label: 'Long tasks / total'},
    {key: 'events', label: 'Slow events / max'},
    {key: 'memory', label: 'Tab memory'}
];
</script>
