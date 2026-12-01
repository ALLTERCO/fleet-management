/** Everything needed to expand a scope inside one organization. */
export interface FleetMembership {
    members: readonly MemberDevice[];
    locationParents: ReadonlyMap<number, number | null>;
    allDeviceIds: readonly string[];
}

interface MemberDevice {
    deviceId: string;
    groupIds: readonly number[];
    locationId: number | null;
    tagKeys: readonly string[];
}
