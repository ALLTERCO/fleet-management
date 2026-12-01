import {DevicesDeviceRpcFacade} from '@modules/devices/public/facade/devices.deviceRpc.facade';
import {Injectable} from '@nestjs/common';

/** Sends a media call to a device and answers what the device answers. */
/** What PlacesDashboardsMediaDeviceService offers its takers. */
interface PlacesDashboardsMediaDeviceServiceContract
    extends Pick<PlacesDashboardsMediaDeviceService, 'send'> {}

@Injectable()
export class PlacesDashboardsMediaDeviceService
    implements PlacesDashboardsMediaDeviceServiceContract
{
    public constructor(private readonly deviceRpc: DevicesDeviceRpcFacade) {}

    /** Calls `deviceMethod` on the device; `label` names the call in a failure. */
    public send(
        shellyID: string,
        label: string,
        deviceMethod: string,
        payload: Record<string, unknown>
    ) {
        const device = this.deviceRpc.getDeviceOrThrow(shellyID);
        return this.deviceRpc.wrapDeviceRpc(label, () =>
            device.sendRPC(deviceMethod, payload)
        );
    }
}
