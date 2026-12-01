<script setup lang="ts">
import {useRouter} from 'vue-router';

import {canAccessPage, NO_ACCESS_PATH} from '@/auth/pageAccess';
import Spinner from '@/components/core/Spinner.vue';
import {MONITORING_CLUSTERS} from '@/helpers/monitoringNavigation';
import {useAuthStore} from '@/stores/auth';

const router = useRouter();
const authStore = useAuthStore();
const first = MONITORING_CLUSTERS.find((cluster) =>
    canAccessPage(cluster.path, authStore)
);
router.replace(first?.path ?? NO_ACCESS_PATH);
</script>
<template><div class="flex items-center justify-center gap-2 py-8 text-sm text-[var(--color-text-tertiary)]"><Spinner size="xs" /> Redirecting...</div></template>
