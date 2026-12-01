// What devices asks ai-assistant about the device event journal rule. App
// provides the adapter under this class and fills devices' internal slot with
// it while Nest builds the context.

/** The rule that decides which device events are journaled. */
export abstract class DevicesJournalRule {
    /** True when the event is journaled; sync, it runs per device event. */
    public abstract shouldJournalDeviceEvent(
        organizationId: string,
        deviceId: string,
        eventType: string,
        nowMs?: number
    ): boolean;
}
