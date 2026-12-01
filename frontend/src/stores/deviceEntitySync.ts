// main.ts wires the entity store in here, so the device store can tell it
// about entity changes without importing it.

/** What the device store asks of the entity store. */
export type DeviceEntitySync = {
    readonly entities: Readonly<Record<string, unknown>>;
    removeEntities(ids: string[]): void;
    fetchEntitiesOfDevices(shellyIDs: readonly string[]): Promise<void>;
};

let source: (() => DeviceEntitySync) | undefined;

export function connectDeviceEntitySync(next: () => DeviceEntitySync): void {
    source = next;
}

export function deviceEntitySync(): DeviceEntitySync | undefined {
    return source?.();
}
