// The slot behind virtual-devices' Node-RED guard port; app wiring fills it before boot.

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {VirtualDevicesNodeRedGuard} from '../../../public/ports/virtualDevices.nodeRedGuard.port';
import type {VirtualDevicesNodeRedCall} from '../../../public/types/virtualDevices.nodeRed.types';

// One slot, filled by app wiring before boot.
const slot: {guard?: VirtualDevicesNodeRedGuard} = {};

export function setVirtualDevicesNodeRedGuard(
    guard: VirtualDevicesNodeRedGuard | undefined
): void {
    slot.guard = guard;
}

/** Automation's Node-RED call guard; throws while unset. */
export function assertNodeRedServiceMayCall(
    sender: Caller,
    call: VirtualDevicesNodeRedCall
): void {
    if (!slot.guard) {
        throw new Error('Virtual devices Node-RED guard port is not wired');
    }
    slot.guard.assertNodeRedServiceMayCall(sender, call);
}
