import {computed, type Ref} from 'vue';

import {useLocationDeviceScope} from '@/composables/useLocationDeviceScope';
import {
    healthOfDevices,
    type LocationHealth
} from '@/composables/useLocationStatus';
import {useDevicesStore} from '@/stores/devices';
import {useLocationsStore} from '@/stores/locations';

import type {Location as ApiLocation} from '@api/location';

const UNIT_KINDS = new Set(['site', 'building']);

// The outermost site or building at or above a location: the unit its devices
// roll up to. Null when there is none or the walk meets a parent cycle.
export function unitIdOf(
    locationId: number | null,
    byId: Map<number, ApiLocation>
): number | null {
    let unit: number | null = null;
    const seen = new Set<number>();
    let id = locationId;
    while (id != null) {
        // A parent cycle has no outermost root: its devices go to No site.
        if (seen.has(id)) return null;
        seen.add(id);
        const loc = byId.get(id);
        if (!loc) break;
        if (UNIT_KINDS.has(loc.kind)) unit = id;
        id = loc.parentLocationId;
    }
    return unit;
}

// A site root is its own unit: a site, or a building with no site above it.
export function isSiteRoot(
    location: ApiLocation,
    byId: Map<number, ApiLocation>
): boolean {
    return unitIdOf(location.id, byId) === location.id;
}

export function siteRoots(locations: ApiLocation[]): ApiLocation[] {
    const byId = new Map(locations.map((loc) => [loc.id, loc]));
    return locations.filter((loc) => isSiteRoot(loc, byId));
}

// The sites a site-scoped widget shows: every site root, sorted by
// name, narrowed to a configured id set when one is given. One home for the rule
// the Site Grid and Cross-Site widgets both need.
export function useSiteLocations(locationIds: Ref<number[] | undefined>) {
    return computed(() => {
        const sites = siteRoots(
            Object.values(useLocationsStore().locations)
        ).sort((a, b) => a.name.localeCompare(b.name));
        const allow = locationIds.value;
        if (!allow?.length) return sites;
        const set = new Set(allow);
        return sites.filter((loc) => set.has(loc.id));
    });
}

// Health per site root and for No site devices, with membership from location
// assignments. Unknown (empty, zero) until the scope and devices loaded.
export function useSiteRootHealth() {
    const locationsStore = useLocationsStore();
    const devicesStore = useDevicesStore();
    const rootIds = computed(() =>
        siteRoots(Object.values(locationsStore.locations)).map((loc) => loc.id)
    );
    const {
        deviceIdsByRoot,
        allDeviceIds,
        status: scopeStatus
    } = useLocationDeviceScope(rootIds);

    const health = computed<Map<number, LocationHealth>>(() => {
        void devicesStore.devicesVersion;
        const out = new Map<number, LocationHealth>();
        if (scopeStatus.value !== 'complete') return out;
        for (const [rootId, ids] of Object.entries(deviceIdsByRoot.value)) {
            const devices = ids
                .map((sid) => devicesStore.devices[sid])
                .filter((device) => device !== undefined);
            out.set(Number(rootId), healthOfDevices(devices));
        }
        return out;
    });

    const unassigned = computed<LocationHealth>(() => {
        void devicesStore.devicesVersion;
        const ready =
            scopeStatus.value === 'complete' &&
            devicesStore.initialLoadComplete;
        const inSite = new Set(allDeviceIds.value);
        return healthOfDevices(
            ready
                ? Object.entries(devicesStore.devices)
                      .filter(([sid]) => !inSite.has(sid))
                      .map(([, device]) => device)
                : []
        );
    });

    return {health, unassigned, status: scopeStatus};
}
