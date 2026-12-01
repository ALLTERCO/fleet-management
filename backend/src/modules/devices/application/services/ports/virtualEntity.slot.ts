// Forwarders of the virtual entity and entity command members of devices'
// device-list source port; the slot itself lives in deviceListSource.slot.
import {wiredDeviceListSource} from './deviceListSource.slot';

import type {
    DevicesVirtualEntityListInput,
    DevicesVirtualEntityOwnerDeps,
    DevicesVirtualEntityOwnerSummary,
    DevicesVirtualEntityReadDeps,
    DevicesVirtualEntityResolution,
    DevicesVirtualEntityResolveInput,
    DevicesVirtualRoleCommandContext,
    DevicesVirtualRoleCommandInput,
    DevicesVirtualRoleCommandResult
} from '../../../public/types/devices.virtualEntity.types';

export function isVirtualEntityId(entityId: string): boolean {
    return wiredDeviceListSource().isVirtualEntityId(entityId);
}

// The async forwarders reject (never throw) while the port is not wired.
export async function resolveVirtualEntity(
    input: DevicesVirtualEntityResolveInput,
    deps: DevicesVirtualEntityReadDeps
): Promise<DevicesVirtualEntityResolution | null> {
    return wiredDeviceListSource().resolveVirtualEntity(input, deps);
}

export async function listVirtualEntities(
    input: DevicesVirtualEntityListInput,
    deps: DevicesVirtualEntityReadDeps
): Promise<DevicesVirtualEntityResolution[]> {
    return wiredDeviceListSource().listVirtualEntities(input, deps);
}

export async function listVirtualEntityOwners(
    input: {organizationId: string},
    deps: DevicesVirtualEntityOwnerDeps
): Promise<DevicesVirtualEntityOwnerSummary[]> {
    return wiredDeviceListSource().listVirtualEntityOwners(input, deps);
}

export async function invokeVirtualDeviceRoleCommand(
    organizationId: string,
    input: DevicesVirtualRoleCommandInput,
    context: DevicesVirtualRoleCommandContext
): Promise<DevicesVirtualRoleCommandResult> {
    return wiredDeviceListSource().invokeVirtualDeviceRoleCommand(
        organizationId,
        input,
        context
    );
}
