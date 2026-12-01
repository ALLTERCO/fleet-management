<template>
    <p v-if="feedback" :class="feedback.error ? 'form-feedback form-feedback--error' : 'form-feedback'" :role="feedback.error ? 'alert' : 'status'">
        {{ feedback.message }}
    </p>
</template>

<script setup lang="ts">
export interface Feedback {
    message: string;
    error?: boolean;
}
defineProps<{feedback?: Feedback}>();
</script>

<style scoped>
.form-feedback {
    margin: 0;
    color: var(--color-success-text);
    font-size: var(--type-body);
    overflow-wrap: anywhere;
}
.form-feedback--error { color: var(--color-danger-text); }
</style>
