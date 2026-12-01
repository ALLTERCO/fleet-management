// What virtual-devices asks automation for: the Node-RED service call guard.
// Not a Nest token: app wiring fills virtual-devices' internal slot with it
// before boot.
import type {Caller} from '../../../../platform/rpc/Caller';
import type {VirtualDevicesNodeRedCall} from '../types/virtualDevices.nodeRed.types';

/** The Node-RED guard virtual-devices forwards to automation. */
export abstract class VirtualDevicesNodeRedGuard {
    /** Returns when the sender may make the call; throws the refusal otherwise. */
    public abstract assertNodeRedServiceMayCall(
        sender: Caller,
        call: VirtualDevicesNodeRedCall
    ): void;
}
