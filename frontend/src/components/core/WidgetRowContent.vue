<template>
    <figure class="widget-avatar w-12 h-12 aspect-square border rounded-full shrink-0">
        <slot name="image">
            <img class="rounded-full" :src="GENERIC_LOGO" alt="Shelly" />
        </slot>
    </figure>
    <div class="grow text-left overflow-hidden min-w-0">
        <div class="font-semibold leading-snug">
            <slot name="name"><span>Widget Name</span></slot>
        </div>
        <slot v-if="!stripped" name="description" />
    </div>
    <div v-if="!stripped" class="min-w-[var(--touch-target-min)] min-h-[var(--touch-target-min)] flex items-center justify-center shrink-0">
        <input v-if="selectMode" type="checkbox" class="w-4 h-4" :value="selected" :checked="selected" />
        <slot v-else name="action" :vertical="true" />
    </div>
</template>

<script setup lang="ts">
import {GENERIC_LOGO} from '@/helpers/device';

defineProps<{
    stripped?: boolean;
    selectMode?: boolean;
    selected?: boolean;
}>();
</script>
