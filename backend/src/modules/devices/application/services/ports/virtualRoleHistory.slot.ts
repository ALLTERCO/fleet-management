// The slot behind devices' virtual role history port; app wiring fills it before boot.
import type {DevicesVirtualRoleHistory} from '../../../public/ports/devices.virtualRoleHistory.port';
import type {
    DevicesVirtualRoleHistoryInput,
    DevicesVirtualRoleHistoryResult,
    DevicesVirtualRoleSource,
    DevicesVirtualSourceAttributed,
    DevicesVirtualSourceOrganization,
    DevicesVirtualSourceSender
} from '../../../public/types/devices.virtualRoleHistory.types';

// One slot, filled by app wiring before boot.
const slot: {history?: DevicesVirtualRoleHistory} = {};

export function setDevicesVirtualRoleHistory(
    history: DevicesVirtualRoleHistory | undefined
): void {
    slot.history = history;
}

function notWired(): Error {
    return new Error('Devices virtual role history port is not wired');
}

export function loadVirtualRoleHistorySources(
    organizationId: DevicesVirtualSourceOrganization,
    virtualDeviceListIds: readonly number[]
): Promise<Map<number, DevicesVirtualRoleSource[]>> {
    if (!slot.history) return Promise.reject(notWired());
    return slot.history.loadVirtualRoleHistorySources(
        organizationId,
        virtualDeviceListIds
    );
}

export function readVirtualDeviceRoleHistory(
    organizationId: string,
    input: DevicesVirtualRoleHistoryInput
): Promise<DevicesVirtualRoleHistoryResult> {
    if (!slot.history) return Promise.reject(notWired());
    return slot.history.readVirtualDeviceRoleHistory(organizationId, input);
}

export function filterReadableVirtualSourceMap<
    T extends DevicesVirtualSourceAttributed
>(
    sender: DevicesVirtualSourceSender,
    sources: ReadonlyMap<number, readonly T[]>,
    window?: {from: Date | string; to: Date | string}
): Promise<Map<number, T[]>> {
    if (!slot.history) return Promise.reject(notWired());
    return slot.history.filterReadableVirtualSourceMap(sender, sources, window);
}
