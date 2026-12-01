// The slot behind devices' request-checks port; app wiring fills it before boot.
import type {
    DeviceRelationshipsQueryResponse,
    DeviceRelationshipsResponse
} from '../../../../../types/api/device';
import type {DevicesRequestChecks} from '../../../public/ports/devices.requestChecks.port';
import type {
    DevicesNodeRedSender,
    DevicesNodeRedServiceCall,
    DevicesRelationshipsGetInput,
    DevicesRelationshipsQueryInput
} from '../../../public/types/devices.requestChecks.types';

// One slot, filled by app wiring before boot.
const slot: {checks?: DevicesRequestChecks} = {};

export function setDevicesRequestChecks(
    checks: DevicesRequestChecks | undefined
): void {
    slot.checks = checks;
}

function notWired(): Error {
    return new Error('Devices request checks port is not wired');
}

export function assertAssetBelongsToOrg(
    organizationId: string,
    assetId: string | null | undefined
): Promise<void> {
    if (!slot.checks) return Promise.reject(notWired());
    return slot.checks.assertAssetBelongsToOrg(organizationId, assetId);
}

export function getDeviceRelationships(
    input: DevicesRelationshipsGetInput
): Promise<DeviceRelationshipsResponse> {
    if (!slot.checks) return Promise.reject(notWired());
    return slot.checks.getDeviceRelationships(input);
}

export function queryDeviceRelationships(
    input: DevicesRelationshipsQueryInput
): Promise<DeviceRelationshipsQueryResponse> {
    if (!slot.checks) return Promise.reject(notWired());
    return slot.checks.queryDeviceRelationships(input);
}

export function assertNodeRedServiceMayCall(
    sender: DevicesNodeRedSender,
    call: DevicesNodeRedServiceCall
): void {
    if (!slot.checks) throw notWired();
    slot.checks.assertNodeRedServiceMayCall(sender, call);
}
