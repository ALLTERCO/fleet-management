// The slot behind devices' energy sensor reads port; app fills it while Nest builds the context.
import type {DevicesEnergySensorReads} from '../../../public/ports/devices.energySensorReads.port';
import type {
    DevicesResolvedScope,
    DevicesScopeSelector,
    DevicesScopeSender,
    DevicesScopeSource,
    DevicesSensorRowReader,
    DevicesSensorSenderCapabilities
} from '../../../public/types/devices.energySensorReads.types';
import type {DevicesVirtualSourceOrganization} from '../../../public/types/devices.virtualRoleHistory.types';

// One slot, filled by app while Nest builds the context.
const slot: {reads?: DevicesEnergySensorReads} = {};

export function setDevicesEnergySensorReads(
    reads: DevicesEnergySensorReads | undefined
): void {
    slot.reads = reads;
}

function notWired(): Error {
    return new Error('Devices energy sensor reads port is not wired');
}

export function virtualSourceOrganization(
    organizationId: string | null | undefined,
    sender: DevicesSensorSenderCapabilities
): DevicesVirtualSourceOrganization {
    if (!slot.reads) throw notWired();
    return slot.reads.virtualSourceOrganization(organizationId, sender);
}

export function resolveScope(
    sender: DevicesScopeSender,
    selector: DevicesScopeSelector,
    scopeSource: DevicesScopeSource
): Promise<DevicesResolvedScope> {
    if (!slot.reads) throw notWired();
    return slot.reads.resolveScope(sender, selector, scopeSource);
}

export function senderCanCrossOrganizations(
    sender: DevicesSensorSenderCapabilities
): boolean {
    if (!slot.reads) throw notWired();
    return slot.reads.senderCanCrossOrganizations(sender);
}

function wiredReads(): DevicesEnergySensorReads {
    if (!slot.reads) throw notWired();
    return slot.reads;
}

/** The default sensor rows, read through the port; throws while it is unset. */
export const defaultSensorRowReader: DevicesSensorRowReader = {
    queryEvents: (opts) => wiredReads().queryDefaultSensorEvents(opts),
    queryNumeric: (opts) => wiredReads().queryDefaultSensorNumeric(opts)
};

/** The default device lookups, read through the port; throws while it is unset. */
export const defaultScopeSource: DevicesScopeSource = {
    resolveScopeShellyIDs: (opts) =>
        wiredReads().resolveDefaultScopeShellyIDs(opts),
    resolveGroupDevices: (groupId, organizationId) =>
        wiredReads().resolveDefaultGroupDevices(groupId, organizationId),
    resolveDevices: (shellyIDs) =>
        wiredReads().resolveDefaultDevices(shellyIDs),
    resolveFleetDevices: () => wiredReads().resolveDefaultFleetDevices()
};
