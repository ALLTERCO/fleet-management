// A registration read's watch for access changes. Device-connection keeps the
// registry and flips changed on this same object while the read is in flight.
export interface DevicesAccessChangeWatch {
    readonly externalId: string;
    changed: boolean;
}
