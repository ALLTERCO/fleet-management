// What devices' RPC component asks the modules above it for the per-device
// debug switches: journal debug (ai-assistant) and EM live debug (energy).
// App provides the adapter under this class and fills devices' internal slot
// with it while the Nest context is built.
import type {
    DevicesDebugUntil,
    DevicesEmLiveDebugPage,
    DevicesEmLiveDebugReadInput,
    DevicesEmLiveDebugSetInput,
    DevicesJournalDebugInput
} from '../types/devices.debugToggles.types';

/** ai-assistant's and energy's per-device debug switches for devices. */
export abstract class DevicesDebugToggles {
    public abstract setJournalDebug(
        input: DevicesJournalDebugInput
    ): Promise<DevicesDebugUntil>;

    public abstract setEmLiveDebug(
        input: DevicesEmLiveDebugSetInput
    ): Promise<DevicesDebugUntil>;

    /** Null when the device has no capture. */
    public abstract readEmLiveDebug(
        input: DevicesEmLiveDebugReadInput
    ): Promise<DevicesEmLiveDebugPage | null>;
}
