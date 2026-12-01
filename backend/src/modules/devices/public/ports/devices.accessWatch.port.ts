// What devices asks device-connection about access changes that arrive while a
// registration reads its device row. Not a Nest token: app wiring fills
// devices' internal slot with it before boot.
import type {DevicesAccessChangeWatch} from '../types/devices.accessWatch.types';

/** The access change watch a registration read holds. */
export abstract class DevicesAccessWatch {
    /** Starts watching a device; the returned object is the registered one. */
    public abstract watchAccessChange(
        externalId: string
    ): DevicesAccessChangeWatch;

    /** Stops a watch started by watchAccessChange. */
    public abstract endAccessChangeWatch(watch: DevicesAccessChangeWatch): void;
}
