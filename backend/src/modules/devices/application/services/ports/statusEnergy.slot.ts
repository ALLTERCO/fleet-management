// The slot behind devices' status energy port; app fills it while Nest builds the context.
import type {DevicesStatusEnergy} from '../../../public/ports/devices.statusEnergy.port';
import type {DevicesStatusEmStatsRow} from '../../../public/types/devices.statusEnergy.types';

// One slot, filled by app while Nest builds the context.
const slot: {energy?: DevicesStatusEnergy} = {};

export function setDevicesStatusEnergy(
    energy: DevicesStatusEnergy | undefined
): void {
    slot.energy = energy;
}

function wired(): DevicesStatusEnergy {
    if (!slot.energy) {
        throw new Error('Devices status energy port is not wired');
    }
    return slot.energy;
}

export function positiveDelta(current: number, last: number): number | null {
    return wired().positiveDelta(current, last);
}

export function enqueueEmStatsRow(row: DevicesStatusEmStatsRow): void {
    wired().enqueueEmStatsRow(row);
}
