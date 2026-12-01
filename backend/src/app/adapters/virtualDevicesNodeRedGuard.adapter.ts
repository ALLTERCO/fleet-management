import {VirtualDevicesNodeRedGuard} from '../../modules/virtual-devices/virtual-devices.module';

import type {AutomationFacade} from '../../modules/automation/public/facade/automation.facade';
import type {VirtualDevicesNodeRedCall} from '../../modules/virtual-devices/public/types/virtualDevices.nodeRed.types';
import type {Caller} from '../../platform/rpc/Caller';

/** virtual-devices' Node-RED guard port over automation's facade. */
export class VirtualDevicesNodeRedGuardAdapter
    implements VirtualDevicesNodeRedGuard
{
    public constructor(
        private readonly automation: () => AutomationFacade | undefined
    ) {}

    public assertNodeRedServiceMayCall(
        sender: Caller,
        call: VirtualDevicesNodeRedCall
    ): void {
        const facade = this.automation();
        if (!facade) {
            throw new Error(
                'Virtual devices Node-RED guard port is used before the app is built'
            );
        }
        facade.assertNodeRedServiceMayCall(sender, call);
    }
}
