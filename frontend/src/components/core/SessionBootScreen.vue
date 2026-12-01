<template>
    <!-- Same markup and styles as the first-paint screen in index.html. -->
    <div class="fm-boot" role="status" aria-live="polite">
        <div class="fm-boot__logo" aria-hidden="true" />
        <div class="fm-boot__spin" aria-hidden="true" />
        <p>{{ text }}</p>
    </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{text?: string}>(), {text: 'Loading…'});
</script>
