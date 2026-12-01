// Only questions leave this object, never the maps authorization reads.

import type {OrgMembershipIndex} from '../../../public/types/identityAccess.types';

export type {OrgMembershipIndex};

// Deepest place chain walked; matches the depth cap of the SQL tree walk.
const MAX_PLACE_DEPTH = 64;

export function createOrgMembership(maps: {
    deviceToGroups: ReadonlyMap<string, ReadonlySet<number>>;
    deviceToLocation: ReadonlyMap<string, number>;
    groupToLocation: ReadonlyMap<number, number>;
    locationParents: ReadonlyMap<number, number | null>;
}): OrgMembershipIndex {
    const {deviceToGroups, deviceToLocation, groupToLocation, locationParents} =
        maps;

    // The place itself, then every place above it.
    function addChain(start: number, into: Set<number>): void {
        let current: number | null | undefined = start;
        for (
            let depth = 0;
            current !== null &&
            current !== undefined &&
            depth < MAX_PLACE_DEPTH;
            depth++
        ) {
            // A place already added has its chain added too.
            if (into.has(current)) return;
            into.add(current);
            current = locationParents.get(current);
        }
    }

    const index: OrgMembershipIndex = {
        deviceInGroup(shellyId, groupId) {
            return deviceToGroups.get(shellyId)?.has(groupId) ?? false;
        },
        deviceLocations(shellyId) {
            const places = new Set<number>();
            const own = deviceToLocation.get(shellyId);
            if (own !== undefined) addChain(own, places);
            for (const groupId of deviceToGroups.get(shellyId) ?? []) {
                const place = groupToLocation.get(groupId);
                if (place !== undefined) addChain(place, places);
            }
            return places;
        }
    };
    return Object.freeze(index);
}
