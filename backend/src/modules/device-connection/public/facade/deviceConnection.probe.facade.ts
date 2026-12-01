// device-connection's device-info probe for other modules (TARGET 6.4): a plain forwarding facade with no dependencies, so a consumer module can list it in its own providers. Nothing is kept here.
import {Injectable} from '@nestjs/common';

import {fetchDeviceInfoOrUnavailable} from '../../application/services/discovery/probeHost';

/** Reads the identity a Shelly device answers on its LAN address. */
@Injectable()
export class DeviceConnectionProbeFacade {
    /** Forwards to fetchDeviceInfoOrUnavailable. */
    public fetchDeviceInfoOrUnavailable(
        ...args: Parameters<typeof fetchDeviceInfoOrUnavailable>
    ): ReturnType<typeof fetchDeviceInfoOrUnavailable> {
        return fetchDeviceInfoOrUnavailable(...args);
    }
}
