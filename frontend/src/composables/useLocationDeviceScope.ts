import {computed, ref, watch} from 'vue';

import {useDashboardContext} from '@/composables/useDashboardContext';
import {shellyIdsFromGroups} from '@/helpers/groupDevices';
import {useGroupsStore} from '@/stores/groups';
import {useLocationsStore} from '@/stores/locations';

import type {ComputedRef, Ref} from 'vue';

type MaybeLocationIds = ComputedRef<number[]> | Ref<number[]>;

// Only 'complete' yields numbers; pending or failed means unknown, never 0.
export type LocationScopeStatus = 'pending' | 'failed' | 'complete';

function uniqueInts(ids: number[]): number[] {
    return [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
}

function uniqueStrings(ids: string[]): string[] {
    return [...new Set(ids.filter((id) => id.length > 0))];
}

function collectDescendantLocationIds(
    childrenByParent: Record<number, number[]>,
    rootId: number
): number[] {
    const out = new Set<number>();
    const stack = [rootId];
    while (stack.length > 0) {
        const current = stack.pop();
        if (current == null || out.has(current)) continue;
        out.add(current);
        for (const childId of childrenByParent[current] ?? []) {
            stack.push(childId);
        }
    }
    return [...out];
}

export function useLocationDeviceScope(locationIds: MaybeLocationIds) {
    const locationsStore = useLocationsStore();
    void locationsStore.fetchLocations();

    const rootLocationIds = computed(() => uniqueInts(locationIds.value));

    const childrenByParent = computed<Record<number, number[]>>(() => {
        const out: Record<number, number[]> = {};
        for (const loc of Object.values(locationsStore.locations)) {
            if (loc.parentLocationId == null) continue;
            (out[loc.parentLocationId] ??= []).push(loc.id);
        }
        return out;
    });

    const subtreeLocationIdsByRoot = computed<Record<number, number[]>>(() => {
        const out: Record<number, number[]> = {};
        for (const rootId of rootLocationIds.value) {
            out[rootId] = collectDescendantLocationIds(
                childrenByParent.value,
                rootId
            );
        }
        return out;
    });

    const allScopedLocationIds = computed(() =>
        uniqueInts(Object.values(subtreeLocationIdsByRoot.value).flat())
    );

    const deviceIdsByRoot = computed<Record<number, string[]>>(() => {
        const out: Record<number, string[]> = {};
        for (const rootId of rootLocationIds.value) {
            const deviceIds = new Set<string>();
            for (const locationId of subtreeLocationIdsByRoot.value[rootId] ??
                []) {
                for (const assignment of locationsStore.assignmentsByLocation[
                    locationId
                ] ?? []) {
                    if (assignment.subjectType === 'device') {
                        deviceIds.add(assignment.subjectId);
                    }
                }
            }
            out[rootId] = [...deviceIds];
        }
        return out;
    });

    const allDeviceIds = computed(() =>
        uniqueStrings(Object.values(deviceIdsByRoot.value).flat())
    );

    // Locations whose last assignment read failed; re-read on the next scope
    // change or retry().
    const failedIds = ref<Set<number>>(new Set());

    const status = computed<LocationScopeStatus>(() => {
        if (!locationsStore.locationsLoaded) {
            return locationsStore.loading ? 'pending' : 'failed';
        }
        const missing = unloaded(allScopedLocationIds.value);
        if (missing.length === 0) return 'complete';
        return missing.some((id) => failedIds.value.has(id))
            ? 'failed'
            : 'pending';
    });

    function unloaded(ids: number[]): number[] {
        return ids.filter(
            (id) => locationsStore.assignmentsByLocation[id] === undefined
        );
    }

    // Every landed read or write replaces the map; an unchanged map means the
    // read itself failed (the bulk read swallows errors).
    async function readAssignments(ids: number[]) {
        const before = locationsStore.assignmentsByLocation;
        await locationsStore.fetchAssignmentsBulk(ids);
        return {
            unread: unloaded(ids),
            readFailed: locationsStore.assignmentsByLocation === before
        };
    }

    // Runs on every scope change, and on demand through retry().
    async function load(): Promise<void> {
        if (!locationsStore.locationsLoaded) {
            // The setup read covers the first tree read; this re-reads a failed one.
            if (!locationsStore.loading) await locationsStore.fetchLocations();
            return;
        }
        const missing = unloaded(allScopedLocationIds.value);
        if (missing.length === 0) return;
        failedIds.value = new Set(
            [...failedIds.value].filter((id) => !missing.includes(id))
        );
        let result = await readAssignments(missing);
        // A write mid-read makes the store skip that id: read those once more.
        if (!result.readFailed && result.unread.length > 0) {
            result = await readAssignments(result.unread);
        }
        failedIds.value = new Set([...failedIds.value, ...result.unread]);
    }

    // Watch the whole scope by primitive key: a child added under an unchanged
    // root must load, and new arrays with the same ids must not refetch.
    watch(
        () =>
            [
                locationsStore.locationsLoaded,
                ...allScopedLocationIds.value.slice().sort((a, b) => a - b)
            ].join(','),
        load,
        {immediate: true}
    );

    return {
        rootLocationIds,
        subtreeLocationIdsByRoot,
        allScopedLocationIds,
        deviceIdsByRoot,
        allDeviceIds,
        status,
        retry: load
    };
}

// A widget's devices: its groups, else the dashboard location, else all (null).
export function useWidgetDeviceScope(groupIds: () => number[] | undefined) {
    const groupsStore = useGroupsStore();
    const context = useDashboardContext();
    const {allDeviceIds, status} = useLocationDeviceScope(
        computed(() =>
            context.value.locationId !== null ? [context.value.locationId] : []
        )
    );

    const scopedShellyIds = computed<Set<string> | null>(() => {
        const ids = groupIds();
        if (ids?.length) return shellyIdsFromGroups(ids, groupsStore.groups);
        if (context.value.locationId !== null) {
            return new Set(allDeviceIds.value);
        }
        return null;
    });

    // A location scope still loading or failed must not read as empty.
    const locationScopeUnknown = computed(
        () =>
            !groupIds()?.length &&
            context.value.locationId !== null &&
            status.value !== 'complete'
    );

    return {scopedShellyIds, locationScopeUnknown};
}
