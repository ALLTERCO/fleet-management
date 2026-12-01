/** Reads product-wide identities for the meter's stored device ids. */
export interface ExternalIdReader {
    resolveExternalIds(
        internalIds: readonly number[]
    ): Promise<Readonly<Record<number, string>>>;
}

export interface DeviceAccessFilter {
    filterAccessibleDevices(ids: string[]): Promise<Set<string>>;
}
