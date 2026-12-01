export interface MeterBillingScope {
    internalIds: readonly number[];
    idMap: Readonly<Record<number, string>>;
    /** `${externalId}|${channel}` for exactly the points the meters own. */
    channelKeys: Set<string>;
}
