// Caller-org profile (sidebar brand mark). Fetched once after login;
// Organization.ProfileUpdated triggers a guarded refetch.

import {defineStore} from 'pinia';
import {computed, ref} from 'vue';

import {setActiveRegion} from '@/helpers/format';
import {rpcErrorMessage} from '@/helpers/rpcError';
import * as ws from '@/tools/websocket';

import {createStaleGuard} from './staleGuard';

import type {
    OrganizationProfile,
    OrganizationProfilePatch
} from '@api/organization';

export const useOrganizationStore = defineStore('organization', () => {
    const profile = ref<OrganizationProfile | null>(null);
    const loading = ref(false);
    const error = ref<string | null>(null);
    const guard = createStaleGuard();
    let inFlight: Promise<OrganizationProfile | null> | null = null;

    async function fetchProfile(): Promise<OrganizationProfile | null> {
        if (profile.value) return profile.value;
        return refetchProfile();
    }

    // WS liveness entry — always hits the backend; a read, never a bump.
    async function refetchProfile(): Promise<OrganizationProfile | null> {
        if (inFlight) return inFlight;
        loading.value = true;
        error.value = null;
        const token = guard.current();
        inFlight = (async () => {
            try {
                const res = await ws.sendRPC<OrganizationProfile>(
                    'FLEET_MANAGER',
                    'organization.getprofile',
                    {}
                );
                if (guard.isStale(token)) return profile.value;
                profile.value = res;
                // Single wiring point: every date/number/currency a person
                // reads follows the org's region from here on.
                setActiveRegion(res.localeDefault);
                return res;
            } catch (e) {
                if (guard.isStale(token)) return profile.value;
                error.value = rpcErrorMessage(e);
                console.error('[organization] profile fetch failed', e);
                return null;
            } finally {
                if (!guard.isStale(token)) {
                    loading.value = false;
                    inFlight = null;
                }
            }
        })();
        return inFlight;
    }

    async function setProfile(
        patch: OrganizationProfilePatch
    ): Promise<OrganizationProfile | null> {
        const token = guard.bump();
        inFlight = null;
        loading.value = false;
        error.value = null;
        try {
            const result = await ws.sendRPC<OrganizationProfile>(
                'FLEET_MANAGER',
                'organization.setprofile',
                {patch}
            );
            if (guard.isStale(token)) return null;
            guard.bump();
            inFlight = null;
            loading.value = false;
            profile.value = result;
            setActiveRegion(result.localeDefault);
            return result;
        } catch (cause) {
            if (!guard.isStale(token))
                error.value = rpcErrorMessage(
                    cause,
                    'Could not save changes. Try again.'
                );
            return null;
        }
    }

    const brandInitials = computed(() => profile.value?.brandInitials ?? null);
    const brandColor = computed(() => profile.value?.brandColor ?? null);

    function $dispose() {
        guard.bump();
        profile.value = null;
        loading.value = false;
        error.value = null;
        inFlight = null;
        setActiveRegion(null); // next session starts unset, not the old org's
    }

    return {
        profile,
        loading,
        error,
        fetchProfile,
        setProfile,
        refetchProfile,
        brandInitials,
        brandColor,
        $dispose
    };
});
