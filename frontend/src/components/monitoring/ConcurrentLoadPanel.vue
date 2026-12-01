<template>
    <div class="cl-stack">
        <MonitoringSectionHeader
            title="Concurrent Browser Load"
            description="Counts from the server process that answered"
            :status="loadStatus"
        />
        <MonitoringGrid :columns="3">
            <StatCard
                label="Connected Browsers"
                :value="latest.wsClients"
                :spark-data="hist.wsClients"
                :color="chartColors.primary"
            />
            <StatCard
                label="Recent retained incidents"
                :value="latest.wsRetainedIncidents ?? 'Not recorded at this level'"
                :suffix="retainedSuffix"
                :spark-data="hist.wsRetainedIncidents"
                :color="chartColors.danger"
            />
            <StatCard
                label="Worst Buffer"
                :value="latest.wsWorstBufferedKB"
                suffix="KB"
                :spark-data="hist.wsWorstBufferedKB"
                :color="chartColors.warning"
            />
            <StatCard
                label="Broadcast Max"
                :value="latest.broadcastMaxMs"
                suffix="ms"
                :spark-data="hist.broadcastMaxMs"
                :color="chartColors.success"
                :warn="latest.broadcastMaxMs !== null && latest.broadcastMaxMs > 100"
            />
            <StatCard
                label="Serialize Max"
                :value="latest.serializeMaxMs"
                suffix="ms"
                :spark-data="hist.serializeMaxMs"
                :color="chartColors.chart5"
            />
            <StatCard
                label="Event-loop Lag"
                :value="latest.eventLoopLagMs"
                suffix="ms"
                :spark-data="hist.eventLoopLagMs"
                :color="chartColors.chart7"
                :warn="latest.eventLoopLagMs > 50"
                :critical="latest.eventLoopLagMs > 200"
            />
        </MonitoringGrid>
    </div>
</template>

<script setup lang="ts">
import {computed} from 'vue';

import MonitoringGrid from '@/components/monitoring/MonitoringGrid.vue';
import MonitoringSectionHeader from '@/components/monitoring/MonitoringSectionHeader.vue';
import StatCard from '@/components/monitoring/StatCard.vue';
import {chartColors} from '@/helpers/chartUtils';
import {type FlowStatus, useMonitoringStore} from '@/stores/monitoring';

const store = useMonitoringStore();

// Zeroed defaults so the cards render before the first snapshot.
const EMPTY = {
    wsClients: 0,
    wsRetainedIncidents: null,
    wsRetainedOldestTs: null,
    wsRetainedNewestTs: null,
    wsWorstBufferedKB: 0,
    broadcastMaxMs: null,
    serializeMaxMs: null,
    eventLoopLagMs: 0
};
const latest = computed(() => store.latest ?? EMPTY);

const hist = computed(() => ({
    wsClients: store.historyField('wsClients'),
    wsRetainedIncidents: store.historyField('wsRetainedIncidents'),
    wsWorstBufferedKB: store.historyField('wsWorstBufferedKB'),
    broadcastMaxMs: store.historyField('broadcastMaxMs'),
    serializeMaxMs: store.historyField('serializeMaxMs'),
    eventLoopLagMs: store.historyField('eventLoopLagMs')
}));

// Spread between the oldest and newest retained entry, as the data gives it.
const retainedSuffix = computed(() => {
    const {
        wsRetainedIncidents: count,
        wsRetainedOldestTs: oldest,
        wsRetainedNewestTs: newest
    } = latest.value;
    if (typeof count !== 'number') return '';
    if (typeof oldest !== 'number' || typeof newest !== 'number') return '';
    const min = Math.round((newest - oldest) / 60_000);
    if (min < 1) return 'spread under 1 min';
    return min < 120
        ? `spread over ${min} min`
        : `spread over ${Math.round(min / 60)} h`;
});

// Breaking point: a client struggling now, or the server itself stalling.
// Retained incidents are history and never set the status; no live count is unknown.
const loadStatus = computed<FlowStatus>(() => {
    const s = store.latest;
    if (typeof s?.wsCurrentStrugglingClients !== 'number') return 'unknown';
    if (s.wsCurrentStrugglingClients > 0 || s.eventLoopLagMs > 200) return 'critical';
    if ((s.broadcastMaxMs !== null && s.broadcastMaxMs > 100) || s.eventLoopLagMs > 50) return 'warning';
    return s.broadcastMaxMs === null ? 'unknown' : 'healthy';
});
</script>

<style scoped>
.cl-stack {
    display: flex;
    flex-direction: column;
    gap: var(--gap-sm);
}
</style>
