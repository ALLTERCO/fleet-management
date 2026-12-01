export interface DeviceGroup {
    id: number;
    name: string;
}

export interface DeviceGroupMapRow {
    deviceId: number;
    externalId: string;
    groups: DeviceGroup[];
}

export type DeviceGroupsLookup =
    | {found: true; groups: DeviceGroup[]}
    | {found: false};
