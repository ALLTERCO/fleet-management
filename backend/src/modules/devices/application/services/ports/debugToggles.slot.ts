// The slot behind devices' debug-toggles port; app fills it while Nest builds the context.
import type {DevicesDebugToggles} from '../../../public/ports/devices.debugToggles.port';
import type {
    DevicesDebugUntil,
    DevicesEmLiveDebugPage,
    DevicesEmLiveDebugReadInput,
    DevicesEmLiveDebugSetInput,
    DevicesJournalDebugInput
} from '../../../public/types/devices.debugToggles.types';

// One slot, filled by app while Nest builds the context.
const slot: {toggles?: DevicesDebugToggles} = {};

export function setDevicesDebugToggles(
    toggles: DevicesDebugToggles | undefined
): void {
    slot.toggles = toggles;
}

function notWired(): Error {
    return new Error('Devices debug toggles port is not wired');
}

export function setJournalDebug(
    input: DevicesJournalDebugInput
): Promise<DevicesDebugUntil> {
    if (!slot.toggles) return Promise.reject(notWired());
    return slot.toggles.setJournalDebug(input);
}

export function setEmLiveDebug(
    input: DevicesEmLiveDebugSetInput
): Promise<DevicesDebugUntil> {
    if (!slot.toggles) return Promise.reject(notWired());
    return slot.toggles.setEmLiveDebug(input);
}

export function readEmLiveDebug(
    input: DevicesEmLiveDebugReadInput
): Promise<DevicesEmLiveDebugPage | null> {
    if (!slot.toggles) return Promise.reject(notWired());
    return slot.toggles.readEmLiveDebug(input);
}
