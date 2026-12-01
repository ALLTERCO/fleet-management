// The slot behind devices' access watch port; app wiring fills it before boot.
import type {DevicesAccessWatch} from '../../../public/ports/devices.accessWatch.port';
import type {DevicesAccessChangeWatch} from '../../../public/types/devices.accessWatch.types';

// One slot, filled by app wiring before boot.
const slot: {watch?: DevicesAccessWatch} = {};

export function setDevicesAccessWatch(
    watch: DevicesAccessWatch | undefined
): void {
    slot.watch = watch;
}

function wired(): DevicesAccessWatch {
    if (!slot.watch) {
        throw new Error('Devices access watch port is not wired');
    }
    return slot.watch;
}

export function watchAccessChange(
    externalId: string
): DevicesAccessChangeWatch {
    return wired().watchAccessChange(externalId);
}

export function endAccessChangeWatch(watch: DevicesAccessChangeWatch): void {
    wired().endAccessChangeWatch(watch);
}
