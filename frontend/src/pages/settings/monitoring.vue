<template>
    <div class="h-full flex flex-col monitoring-page">
        <h2 class="sr-only">Monitoring</h2>
        <Alert
            v-if="authStore.canViewServerHealth && monitoringStore.metricsStale"
            type="warn"
            role="status"
        >
            <template v-if="monitoringStore.lastMetricsAt !== null">
                Server readings are stale. Last received:
                <time :datetime="new Date(monitoringStore.lastMetricsAt).toISOString()">{{ new Date(monitoringStore.lastMetricsAt).toLocaleString() }}</time>.
            </template>
            <template v-else>No live server readings received yet.</template>
        </Alert>
        <RouterView v-slot="{Component}">
            <Transition name="tab-fade">
                <component :is="Component" :key="$route.path" />
            </Transition>
        </RouterView>
    </div>
</template>

<script setup lang="ts">
import {computed, onMounted, onUnmounted, provide} from 'vue';
import {useRoute} from 'vue-router';

import {canAccessPage} from '@/auth/pageAccess';
import Alert from '@/components/core/Alert.vue';
import {monitoringTabsForPath} from '@/helpers/monitoringNavigation';
import {useAuthStore} from '@/stores/auth';
import {useMonitoringStore} from '@/stores/monitoring';

const monitoringStore = useMonitoringStore();
const authStore = useAuthStore();
const route = useRoute();

// Each cluster of pages shares one tab row; the sidebar holds the clusters.
provide(
    'monitoringTabs',
    computed(() =>
        monitoringTabsForPath(route.path).filter((tab) =>
            canAccessPage(tab.path, authStore)
        )
    )
);

// Server health is polled only for those who may read it.
onMounted(() => {
    if (authStore.canViewServerHealth) monitoringStore.startPolling();
});
onUnmounted(() => monitoringStore.stopPolling());
</script>

<style scoped>
.monitoring-page {
    padding: 0;
}
/* Console-panel refinement, scoped to Monitoring only (does not touch the
   app-wide BasicBlock used elsewhere): flatter surface + hairline border +
   consistent radius, matching the Investigate panels. */
.monitoring-page :deep(.basic-block--darker),
.monitoring-page :deep(.basic-block--default),
.monitoring-page :deep(.basic-block--glass) {
    border: 1px solid var(--color-border-subtle);
    box-shadow: none;
    border-radius: var(--radius-lg, 12px);
}
</style>
