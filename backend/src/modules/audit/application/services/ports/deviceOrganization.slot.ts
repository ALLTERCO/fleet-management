// The slot behind audit's device-organization port; app wiring fills it before boot.
import type {DeviceOrganization} from '../../../public/ports/audit.deviceOrganization.port';

// One slot, filled by app wiring before boot.
const slot: {organization?: DeviceOrganization} = {};

export function setDeviceOrganization(
    organization: DeviceOrganization | undefined
): void {
    slot.organization = organization;
}

/** The device's organization; undefined while unset (the row then has no organization, as for an unknown device). */
export function getDeviceOrg(shellyId: string): string | undefined {
    return slot.organization
        ? slot.organization.getDeviceOrg(shellyId)
        : undefined;
}
