// What devices asks device-connection about deleted devices waiting for their
// purge. App provides the adapter under this class and fills devices' internal
// slot with it while the Nest context is built.

/** The deleted-device set devices' load reconcile and purge worker use. */
export abstract class DevicesRetiredDevices {
    /** Hides a deleted device; atMs is when this process learned of it. */
    public abstract markDeleted(externalId: string, atMs?: number): void;

    /** Replaces the deleted set with the ids waiting for purge, as of asOfMs. */
    public abstract replaceDeleted(
        externalIds: readonly string[],
        asOfMs: number
    ): void;

    /** How many deleted devices this process knows of. */
    public abstract deletedCount(): number;
}
