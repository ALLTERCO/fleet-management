export interface DeviceAccessSender {
    canCrossOrganizations?(): boolean;
    filterAccessibleDevices(shellyIDs: string[]): Promise<Set<string>>;
}
