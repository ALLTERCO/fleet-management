/**
 * What identity-access asks the devices module about a device: its
 * organization from the devices module's live index. Groups join here when
 * identity-access needs them.
 */
export abstract class DeviceMembership {
    /** The device's organization from the live index, or undefined when not known there. */
    public abstract getDeviceOrg(shellyId: string): string | undefined;
}
