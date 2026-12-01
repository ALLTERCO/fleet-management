// What alerts-notifications' system health sweep asks energy about its sync
// pipeline. Not a Nest token: app wiring fills alerts-notifications' internal
// slot with it before boot.

/** The energy sync pipeline readings system health forwards to. */
export abstract class AlertsNotificationsEnergySyncHealth {
    /** Open rejected sync blocks across all organizations. */
    public abstract countOpenRejectedBlocksAll(): Promise<number>;

    /** Open rejected sync blocks per organization id. */
    public abstract countOpenRejectedBlocksByOrg(): Promise<
        Map<string, number>
    >;

    /** Id of the oldest entry still in the sync stream; null when it is empty. */
    public abstract readEmSyncOldestId(): Promise<string | null>;
}
