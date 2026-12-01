// What devices asks the modules above it when a device is removed: drop the
// per-device caches they keep. App provides the adapter under this class and
// fills devices' internal slot with it while the Nest context is built.

/** Per-device cache clears run when a device leaves the collector. */
export abstract class DevicesDeviceRemovalCaches {
    /** Clears energy's classifier cache for the device. */
    public abstract clearEnergyClassifierCacheForDevice(shellyID: string): void;

    /** Clears energy's override cache for the device's numeric id. */
    public abstract clearEnergyOverrideCacheForDevice(deviceId: number): void;

    /** Clears the alerts anomaly band cache for the device. */
    public abstract clearAnomalyBandCacheForDevice(subjectId: string): void;

    /** Clears the alerts change event cache for the device. */
    public abstract clearChangeEventCacheForDevice(subjectId: string): void;
}
