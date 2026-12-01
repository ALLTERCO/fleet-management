<script setup lang="ts">
import {computed, onActivated, onDeactivated, ref, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import Input from '@/components/core/Input.vue';
import PageTemplate from '@/components/core/PageTemplate.vue';
import Modal from '@/components/modals/Modal.vue';
import {organizationReceiptHref} from '@/helpers/organizationReceiptRecovery';
import {useAuthStore} from '@/stores/auth';
import {useOrganizationLifecycleStore} from '@/stores/organizationLifecycle';

const auth = useAuthStore();
const lifecycle = useOrganizationLifecycleStore();
const active = ref(true);
const exportExpired = computed(() => lifecycle.job?.state === 'ready' && (!lifecycle.job.expiresAt || !Number.isFinite(Date.parse(lifecycle.job.expiresAt)) || Date.parse(lifecycle.job.expiresAt) <= Date.now()));
const confirming = ref(false);
const typedName = ref('');
const canDelete = computed(() => lifecycle.loaded && lifecycle.ownerEligible && !!lifecycle.profile?.name && typedName.value === lifecycle.profile.name && !lifecycle.mutating && !lifecycle.deletion);
onActivated(() => { active.value = true; });
onDeactivated(() => { active.value = false; confirming.value = false; typedName.value = ''; });
watch(() => [active.value, lifecycle.contextKey], () => {
    confirming.value = false; typedName.value = '';
    if (active.value && lifecycle.allowed) void lifecycle.load();
}, {immediate: true});
async function closeOrganization(): Promise<void> {
    if (!active.value || !canDelete.value) return;
    if (await lifecycle.requestDeletion(typedName.value)) { confirming.value = false; typedName.value = ''; }
}
</script>

<template>
    <PageTemplate title="Organization data">
        <div class="lifecycle grid">
            <p v-if="!auth.permissionsLoaded" role="alert">Connection unavailable. Reconnect to check your organization. Loss of access does not confirm completed deletion.</p>
            <p v-else-if="!lifecycle.allowed" role="alert">You do not have permission to manage this organization's data.</p>
            <template v-else>

                <p v-if="lifecycle.error" role="alert">{{ lifecycle.error }}</p>
                <p v-if="lifecycle.notice" role="status">{{ lifecycle.notice }}</p>
                <p v-if="lifecycle.loading" role="status">Loading organization data…</p>
                <Button type="blue-hollow" :disabled="lifecycle.loading || lifecycle.mutating" @click="lifecycle.load()">Refresh status</Button>
                <section class="lifecycle-section grid" aria-labelledby="export-heading" :aria-busy="lifecycle.mutating">
                    <h2 id="export-heading">Export organization data</h2>
                    <p>Prepare one ZIP with retained organization data and files. Download copies are available for seven days. Closing the organization removes prepared copies. Copies you already saved cannot be revoked.</p>
                    <details><summary>What is included</summary><p>Includes data you can access. Passwords, credentials, keys and sessions are excluded. Private automation data you cannot access is excluded. Import and disaster recovery restore are not available.</p></details>
                    <p v-if="lifecycle.job" role="status">Export status: {{ lifecycle.job.state }}<span v-if="lifecycle.job.failureCode">. {{ lifecycle.job.failureCode }}</span></p>
                    <p v-if="lifecycle.job?.expiresAt">Available until <time :datetime="lifecycle.job.expiresAt">{{ lifecycle.job.expiresAt }}</time></p>
                    <p v-if="exportExpired">This export copy has expired. Refresh status to prepare another.</p>
                    <Button v-if="lifecycle.job?.state === 'ready'" :disabled="lifecycle.mutating || exportExpired" :loading="lifecycle.mutating" @click="lifecycle.downloadExport()">Download ZIP</Button>
                    <Button v-else :disabled="!lifecycle.loaded || lifecycle.mutating || !!lifecycle.deletion || lifecycle.job?.state === 'queued' || lifecycle.job?.state === 'preparing'" :loading="lifecycle.mutating" @click="lifecycle.requestExport()">Prepare export</Button>
                </section>
                <section class="lifecycle-section grid" aria-labelledby="deletion-heading">
                    <h2 id="deletion-heading">Close organization</h2>
                    <p>This permanently closes this organization and starts deleting its stored data. Fleet access and collection stop, and prepared exports are removed. This cannot be undone.</p>
                    <p>Physical devices stay powered and are not reset. Other organizations and your global identity are preserved. This does not cancel subscriptions. Clearing history while keeping Fleet running is a separate feature and is not available here.</p>
                    <template v-if="lifecycle.loaded && !lifecycle.ownerEligible">
                        <p v-if="lifecycle.eligibility?.reason === 'owner_required'">Only the designated organization owner can close it.</p>
                        <p v-else-if="lifecycle.eligibility?.reason === 'cleanup_handlers_unavailable'">Organization closure is not available yet.</p>
                        <p v-else-if="lifecycle.eligibility?.reason === 'organization_deleting'">Organization closure is already in progress.</p>
                        <p v-else>Organization closure is currently unavailable. Refresh status to check again.</p>
                    </template>
                    <p v-if="lifecycle.deletion" role="status">Closure reference: {{ lifecycle.deletion.id }}. Cleanup status: {{ lifecycle.deletion.state }}. Check the receipt for the current cleanup stage.</p>
                    <Button type="orange" :disabled="!lifecycle.loaded || !lifecycle.ownerEligible || lifecycle.mutating || !!lifecycle.deletion" @click="confirming = true">Close organization</Button>
                </section>
            </template>
            <section v-if="lifecycle.closureSubmitted" class="lifecycle-section grid" aria-labelledby="receipt-heading">
                <h2 id="receipt-heading">Closure receipt</h2>
                <p>Submission may stop your access before a reply arrives. Loss of access does not prove completed deletion.</p>
                <a :href="organizationReceiptHref()">Open closure receipt without Fleet access</a>
                <p v-if="lifecycle.receipt" role="status">Reference {{ lifecycle.receipt.id }}. Status: {{ lifecycle.receipt.state }}. <span v-if="lifecycle.receipt.stage">Stage: {{ lifecycle.receipt.stage }}.</span></p>
                <p v-if="lifecycle.receiptError" role="alert">{{ lifecycle.receiptError }}</p>
                <Button type="blue-hollow" :disabled="lifecycle.checkingReceipt" :loading="lifecycle.checkingReceipt" @click="lifecycle.checkReceipt()">Check closure receipt</Button>
            </section>
        </div>
        <template #modals>
            <Modal v-if="lifecycle.allowed && active" :visible="confirming" :persistent="lifecycle.mutating" @close="confirming = false; typedName = ''">
                <template #title>Close organization permanently?</template>
                <div class="lifecycle-section grid">
                    <p>Export anything you need first. This action cannot be undone.</p>
                    <p>Type the exact organization name: <strong>{{ lifecycle.profile?.name }}</strong></p>
                    <Input v-model="typedName" label="Organization name" :disabled="lifecycle.mutating" :clear="false" autocomplete="off" />
                    <p v-if="lifecycle.error" role="alert">{{ lifecycle.error }}</p>
                </div>
                <template #footer>
                    <Button type="blue-hollow" :disabled="lifecycle.mutating" @click="confirming = false; typedName = ''">Keep organization</Button>
                    <Button type="orange" :disabled="!canDelete" :loading="lifecycle.mutating" @click="closeOrganization">Delete organization</Button>
                </template>
            </Modal>
        </template>
    </PageTemplate>
</template>

<style scoped>
.lifecycle {
    gap: var(--gap-lg);
    color: var(--color-text-primary);
    font-size: var(--type-body);
}
.lifecycle-section, .lifecycle-request { gap: var(--gap-sm); }
.lifecycle-section p { max-width: var(--prose-max-width); color: var(--color-text-secondary); }
.lifecycle h2 { font-size: var(--type-subheading); font-weight: 600; }
.lifecycle h3 { font-size: var(--type-body); font-weight: 600; }
.lifecycle-request { padding: var(--gap-md); background: var(--color-surface-2); border-radius: var(--radius-lg); }
.lifecycle-details { gap: var(--gap-xs); }
.lifecycle-details dt { color: var(--color-text-secondary); }
.lifecycle-details dd { overflow-wrap: anywhere; }
.lifecycle button { justify-self: start; }
.lifecycle-heading { gap: var(--gap-sm); flex-wrap: wrap; }
</style>
