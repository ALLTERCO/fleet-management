import type {NodeTargetScope} from '../types/automationFlowDeviceIds.types';
import type {FleetMembership} from '../types/automationFlowScopeMembers.types';

/** Device ids the scope reaches, sorted once. */
export function devicesInScope(
    scope: NodeTargetScope,
    membership: FleetMembership
): string[] {
    const ids = new Set(scope.deviceIds);
    for (const id of membersByScope(scope, membership)) ids.add(id);
    return [...ids].sort((a, b) => a.localeCompare(b));
}

export function needsMembership(scope: NodeTargetScope): boolean {
    return (
        scope.fleet ||
        scope.groupIds.length > 0 ||
        scope.locationIds.length > 0 ||
        scope.tagKeys.length > 0
    );
}

function membersByScope(
    scope: NodeTargetScope,
    membership: FleetMembership
): readonly string[] {
    if (scope.fleet) return membership.allDeviceIds;
    const groups = new Set(scope.groupIds);
    const places = placesWithin(scope.locationIds, membership.locationParents);
    const tags = new Set(scope.tagKeys);
    return membership.members
        .filter(
            (member) =>
                member.groupIds.some((id) => groups.has(id)) ||
                (member.locationId !== null && places.has(member.locationId)) ||
                member.tagKeys.some((key) => tags.has(key))
        )
        .map((member) => member.deviceId);
}

function placesWithin(
    roots: readonly number[],
    parents: ReadonlyMap<number, number | null>
): Set<number> {
    const children = childIndex(parents);
    const found = new Set<number>();
    const pending = [...roots];
    while (pending.length > 0) {
        const place = pending.pop() as number;
        if (found.has(place)) continue;
        found.add(place);
        pending.push(...(children.get(place) ?? []));
    }
    return found;
}

function childIndex(
    parents: ReadonlyMap<number, number | null>
): Map<number, number[]> {
    const children = new Map<number, number[]>();
    for (const [place, parent] of parents) {
        if (parent === null) continue;
        children.set(parent, [...(children.get(parent) ?? []), place]);
    }
    return children;
}
