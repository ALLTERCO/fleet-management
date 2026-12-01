<template>
    <PageTemplate title="Activity" :tabs="monitoringTabs" fill>
        <ErrorBoundary>
            <MonitoringEmptyState
                v-if="store.obsLevel === 0"
                title="Monitoring is off"
                description="Enable light monitoring to inspect devices, commands, connections, events, and services."
                action-label="Enable Light Monitoring"
                icon="fas fa-wave-square"
                @action="store.changeLevel(1)"
            />

            <template v-else>
                <BasicBlock darker>
                    <div class="mon-stack">
                        <MonitoringSectionHeader title="Live Activity" :status="store.overallStatus" />
                        <MonitoringGrid>
                            <StatCard label="Devices" :value="store.latest?.devicesTotal ?? 'Unavailable'" :spark-data="history.devicesTotal" />
                            <StatCard label="RPC Avg" :value="rpcAvgMs ?? '—'" :suffix="rpcAvgMs === null ? '' : 'ms'" :warn="(rpcAvgMs ?? 0) > 500" :critical="(rpcAvgMs ?? 0) > 1000" />
                            <StatCard label="Events/min" :value="store.latest?.eventsBroadcastRate ?? 0" :spark-data="history.eventsBroadcastRate" />
                            <StatCard label="Connections" :value="store.latest?.wsClients ?? 0" :spark-data="history.wsClients" />
                        </MonitoringGrid>
                    </div>
                </BasicBlock>

                <MonitoringGrid :columns="2">
                    <DrilldownCard
                        title="Device Ingest"
                        icon="fas fa-arrow-right-to-bracket"
                        :status="store.deviceIngestStatus"
                        :items="deviceItems"
                    />
                    <DrilldownCard
                        title="Commands"
                        icon="fas fa-terminal"
                        :status="store.rpcCommandsStatus"
                        :items="commandItems"
                    />
                    <DrilldownCard
                        title="Connections"
                        icon="fas fa-plug"
                        :status="connectionStatus"
                        :items="connectionItems"
                    />
                    <DrilldownCard
                        title="Events"
                        icon="fas fa-bolt"
                        :status="store.eventsStatus"
                        :items="eventItems"
                    />
                    <DrilldownCard
                        title="Services"
                        icon="fas fa-server"
                        :status="servicesStatus"
                        :items="serviceItems"
                    />
                </MonitoringGrid>
            </template>
        </ErrorBoundary>
    </PageTemplate>
</template>

<script setup lang="ts">
import {type ComputedRef, computed, inject} from 'vue';

import BasicBlock from '@/components/core/BasicBlock.vue';
import ErrorBoundary from '@/components/core/ErrorBoundary.vue';
import PageTemplate from '@/components/core/PageTemplate.vue';
import DrilldownCard from '@/components/monitoring/MonitoringDrilldownCard.vue';
import MonitoringEmptyState from '@/components/monitoring/MonitoringEmptyState.vue';
import MonitoringGrid from '@/components/monitoring/MonitoringGrid.vue';
import MonitoringSectionHeader from '@/components/monitoring/MonitoringSectionHeader.vue';
import StatCard from '@/components/monitoring/StatCard.vue';
import {formatMs} from '@/helpers/format';
import {useMonitoringStore} from '@/stores/monitoring';

import type {FlowStatus} from '@/stores/monitoring';
import type {RouteTab} from '@/types/page-template';

const monitoringTabs = inject<ComputedRef<RouteTab[]>>('monitoringTabs');
const store = useMonitoringStore();
// null = no RPC request measured yet (unknown).
const rpcAvgMs = computed(() => store.latest?.rpcAvgMs ?? null);

const history = computed(() => ({
    devicesTotal: store.historyField('devicesTotal'),
    eventsBroadcastRate: store.historyField('eventsBroadcastRate'),
    wsClients: store.historyField('wsClients')
}));

const connectionStatus = computed<FlowStatus>(() => {
    if (!store.latest) return 'unknown';
    return store.latest.wsClients > 0 ? 'healthy' : 'unknown';
});

const servicesStatus = computed<FlowStatus>(() => {
    const statuses = [store.emSyncStatus, store.waitingRoomStatus];
    if (statuses.includes('critical')) return 'critical';
    if (statuses.includes('warning')) return 'warning';
    if (statuses.includes('unknown')) return 'unknown';
    return store.latest ? 'healthy' : 'unknown';
});

const deviceItems = computed(() => [
    {label: 'Online', value: store.latest?.devicesTotal ?? 'Unavailable'},
    {label: 'Init active', value: store.latest?.initActive ?? 'Unavailable'},
    {label: 'Init queued', value: store.latest?.initQueued ?? 'Unavailable'},
    {label: 'Failures/min', value: store.latest?.initFailureRate ?? 0}
]);

const commandItems = computed(() => [
    {label: 'Avg latency', value: formatMs(rpcAvgMs.value)},
    {label: 'Errors/min', value: store.latest?.rpcErrorRate ?? 0},
    {label: 'Success/min', value: store.counterRates.rpc_success ?? 0},
    {label: 'Pending', value: store.pendingRpcCount}
]);

const connectionItems = computed(() => [
    {label: 'Browser sessions', value: store.latest?.wsClients ?? 0},
    {label: 'WS msg/s', value: store.wsMessagesPerSec},
    {label: 'Max buffer', value: `${store.latest?.wsMaxBufferedKB ?? 0}KB`},
    {label: 'Active handles', value: store.latest?.activeHandles ?? 0}
]);

const eventItems = computed(() => [
    {label: 'Callbacks registered', value: store.latest?.eventsReported ? store.latest.eventsListeners : 'Unavailable'},
    {label: 'Types', value: store.latest?.eventsTypes ?? 'Unavailable'},
    {label: 'Broadcast/min', value: store.latest?.eventsBroadcastRate ?? 0},
    {label: 'Broadcast max', value: store.latest?.broadcastMaxMs == null ? 'Unavailable' : formatMs(store.latest.broadcastMaxMs)}
]);

const serviceItems = computed(() => [
    {label: 'Waiting room', value: store.latest?.waitingRoomPending ?? 'Unavailable'},
    {label: 'EM syncs', value: store.latest?.emActiveSyncs ?? 'Unavailable'},
    {label: 'Plugins', value: store.latest?.pluginsLoaded ?? 'Unavailable'},
    {label: 'Registry cache', value: store.latest?.registryCacheSize ?? 'Unavailable'}
]);
</script>

<style scoped>
.mon-stack {
    display: flex;
    flex-direction: column;
    gap: var(--gap-sm);
}
</style>
