<script setup lang="ts">
import {computed, ref} from 'vue';

import Button from '@/components/core/Button.vue';
import {
    beginOrganizationReceiptSignIn,
    endOrganizationReceiptSignIn,
    organizationReceiptHref
} from '@/helpers/organizationReceiptRecovery';
import {getZitadelAuth} from '@/helpers/zitadelAuth';
import {useAuthStore} from '@/stores/auth';
import {useOrganizationLifecycleStore} from '@/stores/organizationLifecycle';

const auth = useAuthStore();
void auth.handleLoginChanged(auth.loggedIn);
const lifecycle = useOrganizationLifecycleStore();
const signInError = ref('');
const signingIn = ref(false);
const signInAvailable = computed(() => !!getZitadelAuth() && !auth.devMode);
async function signIn(): Promise<void> {
    const globalAuth = getZitadelAuth();
    if (!globalAuth || signingIn.value) return;
    signingIn.value = true;
    signInError.value = '';
    try {
        beginOrganizationReceiptSignIn();
        await globalAuth.oidcAuth.signIn(organizationReceiptHref(), {prompt: 'login'});
    } catch {
        endOrganizationReceiptSignIn();
        signInError.value = 'Could not open sign-in. Try again.';
    } finally {
        signingIn.value = false;
    }
}
</script>

<template>
    <main class="closure-receipt grid" aria-labelledby="closure-receipt-title">
        <h1 id="closure-receipt-title">Organization closure receipt</h1>
        <p>This page checks the closure request using your sign-in identity. Fleet access is not required. Loss of access does not confirm completed deletion.</p>
        <p v-if="!lifecycle.closureSubmitted">No closure reference is saved in this browser tab. Return to the tab where you submitted the request.</p>
        <template v-else>
            <p>Use the same account that requested closure.</p>
            <p v-if="lifecycle.receipt" role="status">Reference: {{ lifecycle.receipt.id }}. Status: {{ lifecycle.receipt.state }}.<span v-if="lifecycle.receipt.stage"> Stage: {{ lifecycle.receipt.stage }}.</span></p>
            <p v-if="lifecycle.receiptError" role="alert">{{ lifecycle.receiptError }}</p>
            <Button type="blue-hollow" aria-label="Check closure receipt" :disabled="lifecycle.checkingReceipt" :loading="lifecycle.checkingReceipt" @click="lifecycle.checkReceipt()">Check closure receipt</Button>
        </template>
        <p v-if="signInError" role="alert">{{ signInError }}</p>
        <Button v-if="signInAvailable" aria-label="Sign in to check receipt" :disabled="signingIn" :loading="signingIn" @click="signIn">Sign in to check receipt</Button>
        <p v-else>Receipt sign-in is unavailable. This does not confirm that closure has finished.</p>
    </main>
</template>

<style scoped>
.closure-receipt {
    gap: var(--gap-md);
    padding: var(--gap-lg);
    max-width: var(--prose-max-width);
    margin-inline: auto;
    color: var(--color-text-primary);
    font-size: var(--type-body);
}
.closure-receipt h1 { font-size: var(--type-heading); font-weight: 600; }
.closure-receipt p { color: var(--color-text-secondary); }
.closure-receipt button { justify-self: start; }
</style>

<route lang="json">
{ "meta": { "layout": "basic" } }
</route>
