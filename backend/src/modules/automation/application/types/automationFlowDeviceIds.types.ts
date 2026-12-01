/** Devices, groups, places, tags or the whole fleet one node reaches. */
export interface NodeTargetScope {
    deviceIds: string[];
    groupIds: number[];
    locationIds: number[];
    tagKeys: string[];
    fleet: boolean;
}

/** Turns a scope into the device ids it reaches. */
export type ScopeResolver = (scope: NodeTargetScope) => string[];
