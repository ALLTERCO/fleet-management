import type {DeviceAccessSender} from '../types/energyDeviceAccessFilter.types';

// Which shellyIDs the sender may read; global-provider senders bypass tenant scoping
export async function accessibleShellyIds(
    shellyIDs: readonly string[],
    sender: DeviceAccessSender
): Promise<Set<string>> {
    if (sender.canCrossOrganizations?.() ?? false) return new Set(shellyIDs);
    return sender.filterAccessibleDevices([...shellyIDs]);
}
