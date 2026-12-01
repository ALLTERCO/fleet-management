// The slot behind identity-access's device membership port; app wiring fills it before boot.
import type {DeviceMembership} from '../../../public/ports/identityAccess.deviceMembership.port';

// One slot, filled by app wiring before boot.
const slot: {membership?: DeviceMembership} = {};

export function setDeviceMembership(
    membership: DeviceMembership | undefined
): void {
    slot.membership = membership;
}

/** The device's organization; undefined while unset (the caller then reads the database). */
export function getDeviceOrg(shellyId: string): string | undefined {
    return slot.membership ? slot.membership.getDeviceOrg(shellyId) : undefined;
}
