import {defineStore} from 'pinia';
import {computed, ref, watch} from 'vue';

import {FLEET_MANAGER_HTTP} from '@/constants';
import {formatRpcError} from '@/helpers/domainErrors';
import {CLOSURE_RECOVERY_KEY} from '@/helpers/organizationReceiptRecovery';
import {useAuthStore} from '@/stores/auth';
import {createStaleGuard} from '@/stores/staleGuard';
import {getAccessToken} from '@/tools/http';
import {sendRPC} from '@/tools/websocket';

import type {
    OrganizationDeletionRequest,
    OrganizationExportJob,
    OrganizationProfile
} from '@api/organization';

interface Eligibility {
    eligible: boolean;
    reason: string;
    ownerUserId: string | null;
}

export const useOrganizationLifecycleStore = defineStore(
    'organizationLifecycle',
    () => {
        const auth = useAuthStore();
        const job = ref<OrganizationExportJob | null>(null);
        const profile = ref<OrganizationProfile | null>(null);
        const eligibility = ref<Eligibility | null>(null);
        const deletion = ref<OrganizationDeletionRequest | null>(null);
        const error = ref('');
        const notice = ref('');
        const loading = ref(false);
        const mutating = ref(false);
        const loaded = ref(false);
        const allowed = computed(
            () =>
                auth.permissionsLoaded &&
                auth.canManageOrganizationSettings &&
                !!auth.currentUserId &&
                !!auth.identity?.organizationId &&
                auth.identity.actorKind === 'human' &&
                !auth.identity.credential
        );
        const contextKey = computed(() =>
            allowed.value
                ? JSON.stringify([
                      auth.currentUserId,
                      auth.identity?.organizationId
                  ])
                : ''
        );
        const ownerEligible = computed(
            () =>
                allowed.value &&
                eligibility.value?.eligible === true &&
                eligibility.value.ownerUserId === auth.currentUserId
        );
        const guard = createStaleGuard();
        const receiptId = ref<string | null>(null);
        const receipt = ref<OrganizationDeletionRequest | null>(null);
        const checkingReceipt = ref(false);
        const closureSubmitted = ref(false);
        const receiptError = ref('');
        let receiptSequence = 0;
        const identityKey = computed(() =>
            JSON.stringify([auth.currentUserId, auth.identity?.organizationId])
        );
        let exportKey: string | null = null;
        let deletionKey: string | null = null;
        let receiptOwner = identityKey.value;
        function recoveryOwnerMatches(owner: string): boolean {
            if (!auth.currentUserId) return true;
            if (auth.identity?.organizationId)
                return owner === identityKey.value;
            const savedIdentity: unknown = JSON.parse(owner);
            return (
                Array.isArray(savedIdentity) &&
                savedIdentity[0] === auth.currentUserId
            );
        }
        function saveRecovery(): void {
            try {
                sessionStorage.setItem(
                    CLOSURE_RECOVERY_KEY,
                    JSON.stringify({
                        owner: receiptOwner,
                        key: deletionKey,
                        id: receiptId.value
                    })
                );
            } catch {
                /* Storage can be unavailable in private browsing. */
            }
        }
        function restoreRecovery(): void {
            try {
                const saved = JSON.parse(
                    sessionStorage.getItem(CLOSURE_RECOVERY_KEY) ?? 'null'
                );
                if (
                    !saved ||
                    typeof saved.owner !== 'string' ||
                    typeof saved.key !== 'string' ||
                    !recoveryOwnerMatches(saved.owner)
                )
                    return;
                deletionKey = saved.key;
                receiptOwner = saved.owner;
                receiptId.value =
                    typeof saved.id === 'string' ? saved.id : null;
                closureSubmitted.value = true;
            } catch {
                /* Invalid local recovery data cannot authorize an action. */
            }
        }
        restoreRecovery();
        watch(
            () => auth.signOutGeneration,
            () => {
                guard.bump();
                receiptSequence++;
                deletionKey = null;
                receiptId.value = null;
                receipt.value = null;
                checkingReceipt.value = false;
                closureSubmitted.value = false;
                receiptError.value = '';
            },
            {flush: 'sync'}
        );
        watch(
            contextKey,
            () => {
                guard.bump();
                job.value = null;
                profile.value = null;
                eligibility.value = null;
                deletion.value = null;
                error.value = '';
                notice.value = '';
                loading.value = false;
                mutating.value = false;
                loaded.value = false;
                exportKey = null;
            },
            {flush: 'sync'}
        );

        watch(
            identityKey,
            () => {
                receiptSequence++;
                receipt.value = null;
                checkingReceipt.value = false;
                receiptError.value = '';
                if (!auth.currentUserId) return;
                if (recoveryOwnerMatches(receiptOwner)) return;
                receiptOwner = identityKey.value;
                deletionKey = null;
                receiptId.value = null;
                closureSubmitted.value = false;
                restoreRecovery();
            },
            {flush: 'sync'}
        );

        async function load(): Promise<boolean> {
            if (!allowed.value || mutating.value) return false;
            const token = guard.bump();
            loading.value = true;
            error.value = '';
            loaded.value = false;
            try {
                const [currentProfile, currentEligibility, currentExport] =
                    await Promise.all([
                        sendRPC<OrganizationProfile>(
                            'FLEET_MANAGER',
                            'Organization.GetProfile',
                            {}
                        ),
                        sendRPC<Eligibility>(
                            'FLEET_MANAGER',
                            'Organization.GetDeletionEligibility',
                            {}
                        ),
                        sendRPC<{job: OrganizationExportJob | null}>(
                            'FLEET_MANAGER',
                            'Organization.GetExport',
                            {}
                        )
                    ]);
                if (guard.isStale(token)) return false;
                profile.value = currentProfile;
                eligibility.value = currentEligibility;
                job.value = currentExport.job;
                loaded.value = true;
                return true;
            } catch (failure) {
                if (!guard.isStale(token))
                    error.value = formatRpcError(
                        failure,
                        'Could not load organization data. Reconnect and retry.'
                    );
                return false;
            } finally {
                if (!guard.isStale(token)) loading.value = false;
            }
        }

        async function mutate(
            action: (token: number) => Promise<void>
        ): Promise<boolean> {
            if (!allowed.value || mutating.value) return false;
            const token = guard.bump();
            loading.value = false;
            mutating.value = true;
            error.value = '';
            notice.value = '';
            try {
                await action(token);
                return !guard.isStale(token);
            } catch (failure) {
                if (!guard.isStale(token))
                    error.value = formatRpcError(
                        failure,
                        'Could not confirm this action. Retry to check the same request.'
                    );
                return false;
            } finally {
                if (!guard.isStale(token)) mutating.value = false;
            }
        }

        function requestExport(): Promise<boolean> {
            return mutate(async (token) => {
                exportKey ??= crypto.randomUUID();
                const result = await sendRPC<OrganizationExportJob>(
                    'FLEET_MANAGER',
                    'Organization.RequestExport',
                    {idempotencyKey: exportKey}
                );
                if (guard.isStale(token)) return;
                job.value = result;
                exportKey = null;
                notice.value =
                    'Export preparation requested. Refresh to check progress.';
            });
        }
        function requestDeletion(organizationName: string): Promise<boolean> {
            if (
                !loaded.value ||
                !ownerEligible.value ||
                !profile.value?.name ||
                organizationName !== profile.value.name ||
                deletion.value
            )
                return Promise.resolve(false);
            return mutate(async (token) => {
                deletionKey ??= crypto.randomUUID();
                receiptOwner = identityKey.value;
                saveRecovery();
                closureSubmitted.value = true;
                const caller = identityKey.value;
                const signOutGeneration = auth.signOutGeneration;
                const result = await sendRPC<OrganizationDeletionRequest>(
                    'FLEET_MANAGER',
                    'Organization.RequestDeletion',
                    {
                        idempotencyKey: deletionKey,
                        organizationName,
                        confirmation: 'DELETE_ORGANIZATION_IRREVERSIBLY',
                        scopeVersion: 2
                    }
                );
                if (
                    caller !== identityKey.value ||
                    signOutGeneration !== auth.signOutGeneration
                )
                    return;
                receiptId.value = result.id;
                saveRecovery();
                if (guard.isStale(token)) return;
                deletion.value = result;
                job.value = null;
                notice.value =
                    'Organization closure accepted. Cleanup is in progress. This is not confirmation that deletion has finished.';
            });
        }
        async function checkReceipt(): Promise<boolean> {
            if (checkingReceipt.value || (!receiptId.value && !deletionKey))
                return false;
            const caller = identityKey.value;
            const sequence = ++receiptSequence;
            checkingReceipt.value = true;
            receiptError.value = '';
            try {
                const accessToken = await getAccessToken();
                if (
                    caller !== identityKey.value ||
                    sequence !== receiptSequence
                )
                    return false;
                if (!accessToken) throw new Error('Authentication unavailable');
                const url = receiptId.value
                    ? `/api/organization/deletion/${encodeURIComponent(receiptId.value)}`
                    : '/api/organization/deletion/receipts';
                const response = await fetch(`${FLEET_MANAGER_HTTP}${url}`, {
                    method: receiptId.value ? 'GET' : 'POST',
                    credentials: 'same-origin',
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                        'Content-Type': 'application/json'
                    },
                    ...(!receiptId.value
                        ? {
                              body: JSON.stringify({
                                  idempotencyKey: deletionKey,
                                  limit: 1
                              })
                          }
                        : {})
                });
                if (!response.ok)
                    throw new Error(
                        'Receipt unavailable. Reconnect and retry.'
                    );
                const result: {
                    request?: OrganizationDeletionRequest;
                    operations?: OrganizationDeletionRequest[];
                } = await response.json();
                if (
                    caller !== identityKey.value ||
                    sequence !== receiptSequence
                )
                    return false;
                const current = result.request ?? result.operations?.[0];
                if (!current) {
                    receiptError.value =
                        'No matching closure receipt was found. Submission and completion remain unconfirmed.';
                    return false;
                }
                receipt.value = current;
                receiptId.value = current.id;
                saveRecovery();
                return true;
            } catch (failure) {
                if (
                    caller === identityKey.value &&
                    sequence === receiptSequence
                )
                    receiptError.value = formatRpcError(
                        failure,
                        'Could not check the closure receipt. Completion remains unconfirmed.'
                    );
                return false;
            } finally {
                if (
                    caller === identityKey.value &&
                    sequence === receiptSequence
                )
                    checkingReceipt.value = false;
            }
        }
        function downloadExport(): Promise<boolean> {
            const currentJob = job.value;
            if (
                currentJob?.state !== 'ready' ||
                !currentJob.expiresAt ||
                !Number.isFinite(Date.parse(currentJob.expiresAt)) ||
                Date.parse(currentJob.expiresAt) <= Date.now()
            )
                return Promise.resolve(false);
            return mutate(async (token) => {
                const accessToken = await getAccessToken();
                if (guard.isStale(token)) return;
                if (!accessToken) throw new Error('Authentication unavailable');
                const response = await fetch(
                    `${FLEET_MANAGER_HTTP}/api/organization/exports/${encodeURIComponent(currentJob.id)}`,
                    {
                        credentials: 'same-origin',
                        headers: {Authorization: `Bearer ${accessToken}`}
                    }
                );
                if (!response.ok)
                    throw new Error(
                        'Download unavailable. Refresh export status and retry.'
                    );
                const blob = await response.blob();
                if (guard.isStale(token)) return;
                const url = URL.createObjectURL(blob);
                try {
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `organization-export-${currentJob.id}.zip`;
                    link.click();
                } finally {
                    URL.revokeObjectURL(url);
                }
            });
        }
        return {
            receipt,
            receiptError,
            checkingReceipt,
            closureSubmitted,
            checkReceipt,
            job,
            profile,
            eligibility,
            deletion,
            error,
            notice,
            loading,
            mutating,
            loaded,
            allowed,
            ownerEligible,
            contextKey,
            load,
            requestExport,
            requestDeletion,
            downloadExport
        };
    }
);
