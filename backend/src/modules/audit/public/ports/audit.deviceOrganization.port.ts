// What audit asks the devices module. Not a Nest token: app wiring fills
// audit's internal slot with it before boot.

/** What audit asks the devices module about a device: its organization from the live index. */
export abstract class DeviceOrganization {
    public abstract getDeviceOrg(shellyId: string): string | undefined;
}
