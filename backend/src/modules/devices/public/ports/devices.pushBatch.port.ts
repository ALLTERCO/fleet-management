// What devices asks energy for: Redis push batching. Not a Nest token: app
// wiring fills devices' internal slot with it before boot.

/** Batches pushes that arrive close together into shared appends. */
export abstract class DevicesPushBatch {
    /** Builds one batch; the returned function adds one group and resolves
     *  true once it is stored, false when refused or the append failed.
     *  lingerMs: longest a push waits for others (0 shares one event-loop
     *  turn). maxEntries: most entries in one call; a larger single push goes
     *  alone. append: true per group stored; a rejection refuses the call. */
    public abstract emSyncPushBatch<
        G extends {entries: ReadonlyArray<unknown>}
    >(options: {
        lingerMs: number;
        maxEntries: number;
        append: (groups: G[]) => Promise<boolean[]>;
    }): (group: G) => Promise<boolean>;
}
