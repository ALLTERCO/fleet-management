<template>
    <div class="h-full flex flex-col">
        <h2 class="sr-only">Operations</h2>
        <RouterView v-slot="{Component}">
            <Transition name="tab-fade">
                <component :is="Component" :key="$route.path" />
            </Transition>
        </RouterView>
    </div>
</template>

<script setup lang="ts">
import {computed, provide} from 'vue';

import {canAccessPage} from '@/auth/pageAccess';
import {useAuthStore} from '@/stores/auth';

import type {RouteTab} from '@/types/page-template';

const authStore = useAuthStore();

const allTabs: RouteTab[] = [
    {label: 'Firmware', path: '/operations/firmware', icon: 'fas fa-microchip'},
    {label: 'Backups', path: '/operations/backups', icon: 'fas fa-box-archive'},
    {label: 'Jobs', path: '/operations/jobs', icon: 'fas fa-list-check'}
];

const operationsTabs = computed<RouteTab[]>(() =>
    allTabs.filter((tab) => canAccessPage(tab.path, authStore))
);

provide('operationsTabs', operationsTabs);
</script>
